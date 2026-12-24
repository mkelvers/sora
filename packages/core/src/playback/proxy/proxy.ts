import { attempt, hour } from "@sora/shared";

import { config } from "../../config";
import { StreamTokenError } from "../../errors";
import type { ProviderVideo } from "../providers/provider";
import type { TimelineShift } from "../streams/align";
import { rewrite } from "./playlist";
import { readahead } from "./readahead";
import { Resource } from "./resource";
import { StreamToken } from "./token";
import type { StreamTarget, StreamTargetKind } from "./token";
import { fetchTarget, playlistHostMirrors, readTarget } from "./upstream";
import { StreamUpstreamError } from "./upstream-error";

/**
 * How long tokens handed to clients stay valid.
 *
 * Long enough to finish a movie after pausing; short enough that a leaked
 * link stops working the same day.
 */
export const tokenLifetimeMs = 6 * hour;

export const createStreamToken = (
	url: string,
	kind: StreamTargetKind,
	headers: Record<string, string>,
	{
		accountId,
		audio,
		fonts,
		mirrors = [],
		shifts,
	}: {
		accountId: string;
		audio?: string;
		fonts?: string[];
		mirrors?: string[];
		shifts?: TimelineShift[];
	},
) =>
	new StreamToken(config.streamSigningSecret).sign({
		accountId,
		audio,
		expiresAt: Math.floor((Date.now() + tokenLifetimeMs) / 1000),
		fonts,
		headers,
		kind,
		mirrors,
		shifts,
		url,
	});

export const canFetchStream = async (
	url: string,
	headers: Record<string, string>,
	mirrors: string[],
	signal?: AbortSignal,
) => {
	const { data, error } = await attempt(
		fetchTarget(
			{
				accountId: "",
				expiresAt: 0,
				headers,
				kind: "subtitle",
				mirrors,
				url,
			},
			null,
			signal,
		),
		StreamUpstreamError,
	);

	if (error) {
		// A host that throttles is still up.
		return error.status === 429;
	}

	await data.response.body?.cancel();

	return true;
};

/** What reading a video's playlists takes. */
export type VideoAddress = Pick<ProviderVideo, "url" | "mirrors" | "headers">;

/** An HLS playlist's text, and the URL it came from once redirects were followed. */
export interface Playlist {
	content: string;
	url: string;
}

/**
 * Playback shares one reader that keeps what it read, so a playlist is fetched only once.
 * @throws {StreamUpstreamError} with status 429 when the host throttles for too long.
 */
export type PlaylistReader = (
	url: string,
	headers: Record<string, string>,
	options?: {
		mirrors?: string[];
		signal?: AbortSignal;
	},
) => Promise<Playlist>;

export const readPlaylist: PlaylistReader = async (url, headers, { mirrors = [], signal } = {}) => {
	const playlist = await readTarget(
		{
			accountId: "",
			expiresAt: 0,
			headers,
			kind: "playlist",
			mirrors,
			url,
		},
		signal,
	);

	return {
		content: new TextDecoder().decode(playlist.bytes),
		url: playlist.url,
	};
};

class Master {
	readonly #playlist: Playlist;
	readonly #video: VideoAddress;
	readonly #read: PlaylistReader;

	constructor(playlist: Playlist, video: VideoAddress, read: PlaylistReader) {
		this.#playlist = playlist;
		this.#video = video;
		this.#read = read;
	}

	first(): Promise<Playlist> {
		/** A multivariant playlist's first variant stream, by its URI. */
		const variantPattern = /#EXT-X-STREAM-INF[^\n]*\n\s*(?<uri>[^#\s][^\n]*)/u;

		const variant = variantPattern.exec(this.#playlist.content)?.groups?.uri;

		if (!variant) {
			return Promise.resolve(this.#playlist);
		}

		const variantUrl = new URL(variant.trim(), this.#playlist.url).toString();

		return this.#read(variantUrl, this.#video.headers, {
			mirrors: playlistHostMirrors(variantUrl, this.#playlist.url, [
				this.#video.url,
				...this.#video.mirrors,
			]),
		});
	}
}

export const readSubtitle = async (
	url: string,
	headers: Record<string, string>,
	mirrors: string[],
	maximumBytes?: number,
) => {
	const { data, error } = await attempt(
		readTarget(
			{
				accountId: "",
				expiresAt: 0,
				headers,
				kind: "subtitle",
				mirrors,
				url,
			},
			undefined,
			maximumBytes,
		),
		StreamUpstreamError,
	);

	if (error) {
		return null;
	}

	return new TextDecoder().decode(data.bytes);
};

/** Where an HLS stream's segments start, and how long it runs, in seconds. */
export interface StreamTimeline {
	starts: number[];
	/** `null` when the playlist lists no segments. */
	duration: number | null;
}

export const streamTimeline = async (
	video: VideoAddress,
	read: PlaylistReader = readPlaylist,
): Promise<StreamTimeline> => {
	const master = await read(video.url, video.headers, { mirrors: video.mirrors });
	const { content } = await new Master(master, video, read).first();

	const starts: number[] = [];
	let elapsed = 0;

	for (const [, duration] of content.matchAll(/^#EXTINF:(?<duration>[\d.]+)/gmu)) {
		starts.push(elapsed);
		elapsed += Number(duration);
	}

	if (starts.length === 0) {
		return {
			duration: null,
			starts,
		};
	}

	return {
		duration: elapsed,
		starts,
	};
};

export const warmStream = async (video: VideoAddress, read: PlaylistReader = readPlaylist) => {
	/** How many segments of a stream are loaded before it is played, an init section counting as one. */
	const warmedSegments = 3;

	const variantsPattern = /#EXT-X-STREAM-INF[^\n]*\n\s*(?<uri>[^#\s][^\n]*)/gu;

	const { data: master, error } = await attempt(
		read(video.url, video.headers, { mirrors: video.mirrors }),
		StreamUpstreamError,
	);

	// With several qualities the player picks one, and a guess would load segments nobody asks
	// for.
	if (error || [...master.content.matchAll(variantsPattern)].length > 1) {
		return;
	}

	const { data: playlist, error: variantFailure } = await attempt(
		new Master(master, video, read).first(),
		StreamUpstreamError,
	);

	if (variantFailure) {
		return;
	}

	const segments: StreamTarget[] = [];
	rewrite(playlist.content, playlist.url, (segmentUrl, kind) => {
		if (kind === "segment") {
			segments.push({
				accountId: "",
				expiresAt: 0,
				headers: video.headers,
				kind,
				mirrors: playlistHostMirrors(segmentUrl, playlist.url, [video.url, ...video.mirrors]),
				url: segmentUrl,
			});
		}

		return segmentUrl;
	});
	readahead.warm(segments.slice(0, warmedSegments));
};

export const serveStream = async (
	token: string,
	request: {
		/** The signed-in account asking; the token must have been issued to it. */
		accountId: string;
		range: string | null;
		/** Whether the player only gets ready for an episode that may never be played. */
		preparing?: boolean;
		signal?: AbortSignal;
	},
): Promise<Response> => {
	const target = new StreamToken(config.streamSigningSecret).verify(token);

	if (target.accountId !== request.accountId) {
		throw new StreamTokenError("Stream token was issued to another account");
	}

	const resource = new Resource(target);

	if (target.kind === "segment" && !request.range) {
		return await resource.whole(request.preparing);
	}

	// Rewritten playlists use bare relative tokens, so the token must be the last path
	// segment.
	if (target.kind === "playlist") {
		return await resource.playlist(request.signal);
	}

	if (target.kind === "subtitle" || target.kind === "key") {
		return await resource.small(request.signal);
	}

	if (target.kind === "script") {
		return await resource.script(request.signal);
	}

	if (target.kind === "fonts") {
		return await resource.fonts(request.signal);
	}

	return await resource.stream(request.range, request.signal);
};
