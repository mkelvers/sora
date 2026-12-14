import { second } from "@sora/shared";

import type { ProviderVideo } from "../providers/provider";
import { audioUri } from "../proxy/playlist";
import { readPlaylist } from "../proxy/proxy";
import type { Playlist, PlaylistReader } from "../proxy/proxy";
import { unwrapDisguised } from "../proxy/segment";
import { Tag } from "../proxy/tag";
import { readTarget, mirrorsFor } from "../proxy/upstream";

/** Where a stream's audio segments start and end, in seconds, and the playlist that lists them. */
export interface AudioSegments {
	/** The fragmented MP4 section the segments decode only after; `null` for MPEG-TS. */
	initialization: string | null;
	playlistUrl: string;
	segments: {
		start: number;
		end: number;
		url: string;
	}[];
}

/**
 * The segments to read a video's audio from: for a master playlist, those of
 * the playlist {@link audioUri} picks, in `language` when one is asked for,
 * followed through a rendition that is a master playlist itself.
 *
 * @throws {MissingAudioError} when the video lists audio languages and none is `language`.
 * @throws {StreamUpstreamError} when a playlist cannot be read.
 * @throws {Error} when the audio is encrypted, or its playlists nest too deep.
 */
export const audio = async (
	video: Pick<ProviderVideo, "url" | "headers">,
	{
		language,
		read = readPlaylist,
		signal,
	}: {
		language?: string;
		read?: PlaylistReader;
		/** Stops reading the playlists once aborted. */
		signal?: AbortSignal;
	} = {},
): Promise<AudioSegments> => {
	/** Master playlists followed to the audio, the first included, before giving up on a loop. */
	const masters = 3;

	const follow = async (playlist: Playlist, followed: number): Promise<Playlist> => {
		const uri = audioUri(playlist.content, language);

		if (uri === null) {
			return playlist;
		}

		if (followed === masters) {
			throw new Error("The stream's playlists nest too deep");
		}

		const url = new URL(uri, playlist.url).toString();

		const next = await read(url, video.headers, {
			mirrors: mirrorsFor(url, playlist.url),
			signal,
		});

		return await follow(next, followed + 1);
	};

	const playlist = await follow(
		await read(video.url, video.headers, {
			signal,
		}),
		1,
	);

	if (/^#EXT-X-KEY:(?!METHOD=NONE)/mu.test(playlist.content)) {
		throw new Error("The stream is encrypted");
	}

	const segments: AudioSegments["segments"] = [];
	let initialization: string | null = null;
	let elapsed = 0;
	let duration = 0;

	for (const line of playlist.content.split(/\r?\n/u).map((text) => text.trim())) {
		const { uri: section } = new Tag(line);
		const firstSection = line.startsWith("#EXT-X-MAP:") && section && !initialization;

		if (firstSection) {
			initialization = new URL(section, playlist.url).toString();
		} else if (line.startsWith("#EXTINF:")) {
			duration = Number(/^#EXTINF:(?<seconds>[\d.]+)/u.exec(line)?.groups?.seconds ?? 0);
		} else if (line && !line.startsWith("#")) {
			segments.push({
				end: elapsed + duration,
				start: elapsed,
				url: new URL(line, playlist.url).toString(),
			});
			elapsed += duration;
		}
	}

	return {
		initialization,
		playlistUrl: playlist.url,
		segments,
	};
};

/** A segment's bytes, unwrapped from any image it is disguised as, tried a few times before failing. */
export const readWithRetries = async (
	url: string,
	playlistUrl: string,
	headers: Record<string, string>,
	tries = 1,
): Promise<Uint8Array> => {
	const attempts = 5;

	try {
		const upstream = await readTarget({
			accountId: "",
			expiresAt: 0,
			headers,
			kind: "segment",
			mirrors: mirrorsFor(url, playlistUrl),
			url,
		});

		return unwrapDisguised(upstream.bytes);
	} catch (error) {
		if (tries === attempts) {
			throw error;
		}

		await Bun.sleep(tries * 1.5 * second);

		return await readWithRetries(url, playlistUrl, headers, tries + 1);
	}
};
