import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { attempt, second, sequence } from "@sora/shared";
import { z } from "zod";

import { catalog } from "../../catalog/queries/anime";
import { UnknownEpisodeError, InvalidInputError, PlaybackUnavailableError } from "../../errors";
import type { ProviderAttempt } from "../../errors";
import type { PlaybackMedia, PlaybackSubtitle, SkipSegment } from "../../models/playback";
import type { ContentLanguage } from "../../models/series";
import { requestSkipDetection } from "../../scheduler/queue";
import { locate } from "../../series/episodes";
import { getProviderUnits } from "../episodes/episodes";
import type { ProviderUnit } from "../episodes/episodes";
import { watchable } from "../episodes/versions";
import type { EpisodeVersion } from "../episodes/versions";
import type { ProviderVideo, StreamProvider, StreamQuality } from "../providers/provider";
import { isServedSubtitle, servedLocale, providers } from "../providers/registry";
import {
	canFetchStream,
	createStreamToken,
	readPlaylist,
	readSubtitle,
	streamTimeline,
	tokenLifetimeMs,
	warmStream,
} from "../proxy/proxy";
import type { Playlist, PlaylistReader } from "../proxy/proxy";
import type { StreamTargetKind } from "../proxy/token";
import { playlistHostMirrors } from "../proxy/upstream";
import { StreamUpstreamError } from "../proxy/upstream-error";
import { loadDetections, videoKey } from "../skips/store";
import type { SkipDetection, StoredSkipDetection } from "../skips/store";
import type { Cue } from "../subtitles/vtt";
import { align, invertShifts, shiftTime } from "./align";
import type { TimelineShift } from "./align";
import { hasDubAudio, probeVideos } from "./dub-audio";
import { LanguageTag } from "./language-tag";
import { Menu } from "./menu";
import { isGeneratedSubtitle } from "./subtitle-kind";
import type { SubtitleKind } from "./subtitle-kind";
import { recordSubtitleLanguages, subtitleLanguagesOf } from "./subtitle-languages";
import { readTracks } from "./subtitle-tracks";
import type { ReadTrack } from "./subtitle-tracks";

/** Everything a player needs to play an episode, in every version it has. */
export interface Playback {
	seriesId: string;
	/** The episode's number in the series, from 1. */
	episode: number;
	/** When the stream URLs stop working, as an ISO 8601 timestamp. */
	expiresAt: string;
	/**
	 * Every version a provider can stream right now: dub before sub before
	 * raw, so the first is the one to play by default.
	 */
	media: PlaybackMedia[];
}

export const PlaybackRequestSchema = z.object({
	/** The episode's number in the series, from 1. */
	episode: z.number().int().positive(),
	seriesId: z.string().min(1),
});

export type PlaybackRequest = z.input<typeof PlaybackRequestSchema>;

/** What resolving playback reads, asks, and signs with; tests pass their own. */
export interface PlaybackDependencies {
	providers: readonly StreamProvider[];
	locateEpisode: typeof locate;
	getAnime: typeof catalog.anime;
	watchable: typeof watchable;
	getProviderUnits: typeof getProviderUnits;
	createStreamToken: typeof createStreamToken;
	streamTimeline: typeof streamTimeline;
	canFetchStream: typeof canFetchStream;
	readPlaylist: PlaylistReader;
	readSubtitle: typeof readSubtitle;
	getSkipDetections: typeof loadDetections;
	requestSkipDetection: typeof requestSkipDetection;
	recordSubtitleLanguages: typeof recordSubtitleLanguages;
	warmStream: typeof warmStream;
}

const live: PlaybackDependencies = {
	canFetchStream,
	createStreamToken,
	getAnime: catalog.anime,
	getProviderUnits,
	getSkipDetections: loadDetections,
	locateEpisode: locate,
	providers,
	readPlaylist,
	readSubtitle,
	recordSubtitleLanguages,
	requestSkipDetection,
	streamTimeline,
	warmStream,
	watchable,
};

/** The URL of a stream token for `createStreamToken`'s arguments. */
type StreamUrl = (...token: Parameters<typeof createStreamToken>) => string;

export interface PlaybackOptions {
	/**
	 * Absolute URL of the proxy route that serves stream tokens, such as
	 * `https://api.example/v1/streams`. Each URL in the playback is a token
	 * under it.
	 */
	streamBaseUrl: string;
	/** The account the playback is for; its tokens work for nobody else. */
	accountId: string;
	/** Providers that already failed while this episode was playing. */
	excludeProviders?: readonly string[];
	/**
	 * How long each version may take to resolve before it is left out, in
	 * milliseconds. {@link playbackDeadlineMs} when left out.
	 */
	deadlineMs?: number;
}

/**
 * How long a version may take to resolve. Providers that hang cost their own
 * timeouts one after another, so without a limit a dead provider chain holds
 * playback for minutes; past this a version is given up on, and the others
 * are still served.
 */
export const playbackDeadlineMs = 30 * second;

/** What resolving found for one version. */
interface VersionResult {
	version: PlaybackMedia | null;
	/** The upstream videos behind `version`. */
	videos?: ProviderVideo[];
	/** What reading the subtitle tracks of `videos` found, by the provider's URL. */
	tracks?: Map<string, ReadTrack>;
	/** Whether a provider serving the locale lists the episode. */
	listed: boolean;
	attempts: ProviderAttempt[];
}

interface Script {
	url: string;
	cues: Cue[];
}

/**
 * Asked of providers for every episode, whatever their stored episode lists
 * say. Those lists are snapshots, and a provider's list can leave out a dub
 * its player streams (AniKoto's API leaves out many), so they only decide
 * which provider is asked first.
 */
const alwaysTried: readonly EpisodeVersion[] = [
	{
		language: "dub",
		locale: servedLocale,
	},
	{
		language: "sub",
		locale: servedLocale,
	},
];

export const timelineShifts = async (
	sub: ProviderVideo[],
	dub: ProviderVideo[],
	dependencies: PlaybackDependencies = live,
) => {
	const subVideo = sub.find((video) => video.format === "hls");
	const dubVideo = dub.find((video) => video.format === "hls");

	if (!subVideo || !dubVideo) {
		return null;
	}

	const [subTimeline, dubTimeline] = await Promise.all([
		dependencies.streamTimeline(subVideo, dependencies.readPlaylist),
		dependencies.streamTimeline(dubVideo, dependencies.readPlaylist),
	]);

	/** How much two encodes' lengths may differ and still be one cut, in seconds. */
	const sameLength = 0.1;

	const shifts = align(subTimeline.starts, dubTimeline.starts);

	if (shifts) {
		return shifts;
	}

	// Fixed-length segments leave no scene cuts to align by.
	const lineUp =
		subTimeline.duration !== null &&
		dubTimeline.duration !== null &&
		Math.abs(subTimeline.duration - dubTimeline.duration) <= sameLength;

	if (!lineUp) {
		return null;
	}

	return [
		{
			from: 0,
			offset: 0,
			rate: 0,
		},
	];
};

export const fitToVideo = (segments: SkipSegment[], duration: number | null) => {
	if (duration === null) {
		return segments;
	}

	// One segment past the end means they were all timed to another cut of the episode.
	if (segments.some((segment) => segment.start >= duration - 1)) {
		return [];
	}

	return segments.map((segment) => ({
		...segment,
		end: Math.min(segment.end, duration),
	}));
};

export const withDetectedSongs = (
	segments: SkipSegment[],
	detection: SkipDetection | undefined,
): SkipSegment[] => {
	const kinds = ["opening", "ending"] as const satisfies readonly SkipSegment["kind"][];

	return kinds
		.flatMap((kind): SkipSegment[] => {
			const found = detection?.[kind];
			const provided = segments.filter((segment) => segment.kind === kind);

			if (found === "none") {
				return [];
			}

			// Finales play ending songs over the story too, away from the credits.
			const elsewhere =
				kind === "ending" &&
				found &&
				provided.length > 0 &&
				!provided.some((segment) => segment.start < found.end && found.start < segment.end);

			if (found && !elsewhere) {
				return [
					{
						end: found.end,
						kind,
						start: found.start,
					},
				];
			}

			return provided;
		})
		.toSorted((left, right) => left.start - right.start);
};

/** A provider's subtitle track, with the video it came with. */
interface TrackEntry {
	track: ProviderVideo["subtitles"][number];
	video: ProviderVideo;
}

/**
 * A track as a version serves it, moved onto the version's timeline by `shifts`.
 */
interface ServedTrack extends TrackEntry {
	shifts?: TimelineShift[];
	/** Borrowed from the sub, whose script a dub's actors may not follow. */
	fromSub?: boolean;
}

class Resolution {
	readonly #tokenUrl: StreamUrl;
	readonly #accountId: string;
	readonly #deadlineMs: number;
	readonly #dependencies: PlaybackDependencies;

	static #entries(videos: ProviderVideo[]): TrackEntry[] {
		return videos.flatMap((video) =>
			video.subtitles.map((track) => ({
				track,
				video,
			})),
		);
	}

	static #dubSkips(
		subSegments: SkipSegment[],
		dubSegments: SkipSegment[],
		shifts: TimelineShift[],
	) {
		// Spans identical to the sub's were never timed to the dub.
		const shared =
			subSegments.length === dubSegments.length &&
			subSegments.every((segment, index) => {
				const other = dubSegments[index];

				return (
					segment.kind === other?.kind && segment.start === other.start && segment.end === other.end
				);
			});

		if (!shared) {
			return dubSegments;
		}

		const moved = (time: number) => Math.max(0, Math.round(shiftTime(shifts, time) * 1000) / 1000);

		return subSegments.map((segment) => ({
			end: moved(segment.end),
			kind: segment.kind,
			start: moved(segment.start),
		}));
	}

	constructor(
		tokenUrl: StreamUrl,
		accountId: string,
		deadlineMs: number,
		dependencies: PlaybackDependencies,
	) {
		this.#tokenUrl = tokenUrl;
		this.#accountId = accountId;
		this.#deadlineMs = deadlineMs;
		this.#dependencies = dependencies;
	}

	async versions({ seriesId, episode }: z.output<typeof PlaybackRequestSchema>) {
		const dependencies = this.#dependencies;
		const located = await dependencies.locateEpisode(seriesId, episode);

		const [anime, offered] = await Promise.all([
			dependencies.getAnime(located.anilistId),
			dependencies.watchable(located),
		]);

		// Versions share each provider's episode list.
		const lists = new Map<string, Promise<ProviderUnit[]>>();

		const unitsOf = (provider: StreamProvider) => {
			const list = lists.get(provider.id) ?? dependencies.getProviderUnits(anime, provider);
			lists.set(provider.id, list);

			return list;
		};

		const served = offered.filter(
			(version) =>
				(version.locale === null || version.locale === servedLocale) &&
				!alwaysTried.some(
					(tried) => tried.language === version.language && tried.locale === version.locale,
				),
		);

		return Promise.all(
			[...alwaysTried, ...served].map((version) =>
				this.#beforeDeadline(this.#version(version, located.number, unitsOf), version),
			),
		);
	}

	async shareSubtitles(results: VersionResult[]) {
		const sub = results.find(
			(result) => result.version?.audio === "sub" && !result.version.hardsub,
		);

		const dub = results.find((result) => result.version?.audio === "dub");

		if (!sub?.version || !sub.videos) {
			return;
		}

		if (!dub?.version || !dub.videos) {
			return;
		}

		const script = Resolution.#fullestEnglish(sub);

		if (script) {
			this.#serveDub(dub, Resolution.#withSigns(dub, script));
		}

		const shifts = await this.#alignDub(sub, dub);

		if (!shifts) {
			return;
		}

		dub.version.skip_segments = Resolution.#dubSkips(
			sub.version.skip_segments,
			dub.version.skip_segments,
			shifts,
		);

		const offered = this.#removeCopies(sub, dub, shifts);

		const sameFile = dub.tracks
			?.values()
			.some(({ cues }) => JSON.stringify(cues) === JSON.stringify(script?.cues));

		if (script && !sameFile) {
			offered.add(script.url);
		}

		const onDub = this.#borrow(sub, dub.version, shifts, offered);
		const onSub = this.#borrow(dub, sub.version, invertShifts(shifts));
		dub.version.subtitles = new Menu(dub.version.subtitles, onDub).ordered("dub");
		sub.version.subtitles = new Menu(sub.version.subtitles, onSub).ordered("sub");
	}

	async #alignDub(sub: VersionResult, dub: VersionResult) {
		if (!sub.videos || !dub.videos) {
			return null;
		}

		const aligned = await attempt(
			timelineShifts(sub.videos, dub.videos, this.#dependencies),
			StreamUpstreamError,
		);

		return aligned.data;
	}

	#removeCopies(sub: VersionResult, dub: VersionResult, shifts: TimelineShift[]) {
		const originals = new Set<string>();
		const offset = shifts.some((shift) => shift.offset !== 0 || shift.rate !== 0);

		if (!sub.tracks || !dub.tracks) {
			return originals;
		}

		if (!offset) {
			return originals;
		}

		// Reversed, so a file the sub lists twice comes back once, as its first.
		const scripts = new Map(
			[...sub.tracks].toReversed().flatMap(([url, { cues }]) => {
				if (cues) {
					return [[JSON.stringify(cues), url]];
				}

				return [];
			}),
		);

		const tracks = new Map(dub.tracks);

		// A provider can list the sub's file on a dub whose picture starts
		// later, unchanged, so every line shows before it is said; the sub's
		// file is borrowed instead, moved onto the dub.
		for (const [url, { cues }] of dub.tracks) {
			const original = scripts.get(JSON.stringify(cues));

			if (original) {
				tracks.delete(url);
				originals.add(original);
			}
		}

		if (originals.size > 0) {
			this.#serveDub(dub, tracks);
		}

		return originals;
	}

	#serveDub(dub: VersionResult, tracks: Map<string, ReadTrack>) {
		if (!dub.version || !dub.videos) {
			return;
		}

		dub.tracks = tracks;
		dub.version.subtitles = new Menu(
			this.#subtitles(Resolution.#entries(dub.videos), tracks).filter(
				(track) => track.format === "vtt",
			),
		).ordered("dub");
	}

	static #fullestEnglish({
		videos = [],
		tracks,
	}: Pick<VersionResult, "tracks" | "videos">): Script | null {
		const scripts = Resolution.#entries(videos).flatMap(({ track }): Script[] => {
			const found = tracks?.get(track.url);

			const spoken =
				track.format === "vtt" &&
				isServedSubtitle(track) &&
				!isGeneratedSubtitle(track.label) &&
				found?.kind !== "signs";

			if (!spoken || !found?.cues?.length) {
				return [];
			}

			return [
				{
					cues: found.cues,
					url: track.url,
				},
			];
		});

		return scripts.toSorted((left, right) => right.cues.length - left.cues.length)[0] ?? null;
	}

	static #withSigns(
		{ videos = [], tracks: read }: Pick<VersionResult, "tracks" | "videos">,
		script: Script,
	) {
		// Over some 490 dubs, signs their label did not name held at most 0.27 of the sub's lines
		// and dialogue at least 0.47. Cues are counted as shown: a styled track's animated signs run
		// to thousands of frames, which cleaning joins.
		const signsMaximumShare = 1 / 3;

		const tracks = new Map(read);

		for (const { track } of Resolution.#entries(videos)) {
			const found = tracks.get(track.url);
			const lines = found?.cues?.length ?? Number.POSITIVE_INFINITY;
			const written = isServedSubtitle(track) && !isGeneratedSubtitle(track.label);
			const sparse = written && lines < script.cues.length * signsMaximumShare;

			if (found && sparse) {
				tracks.set(track.url, {
					...found,
					kind: "signs",
				});
			}
		}

		return tracks;
	}

	async settleSkips(results: VersionResult[]) {
		/**
		 * How long checking skip segments against a video's length may hold playback;
		 * past it they go unchecked.
		 */
		const lengthCheckMs = 2 * second;

		const dependencies = this.#dependencies;

		const versions = results.flatMap(({ version, videos }) => {
			const video = videos?.find((candidate) => candidate.format === "hls");

			if (version && video) {
				return [
					{
						key: videoKey(video.url),
						version,
						video,
					},
				];
			}

			return [];
		});

		// Skip segments only add to playback, so nothing here may fail or hold it:
		// without stored detections or the video's length, the provider's stand.
		const stored = await attempt(dependencies.getSkipDetections(versions.map(({ key }) => key)));
		const detections = stored.data ?? new Map<string, StoredSkipDetection>();

		await Promise.all(
			versions.map(async ({ key, version, video }) => {
				const timeline = await attempt(
					Promise.race([
						dependencies.streamTimeline(video, dependencies.readPlaylist),
						sleep(lengthCheckMs).then(() => null),
					]),
				);

				version.skip_segments = withDetectedSongs(
					fitToVideo(version.skip_segments, timeline.data?.duration ?? null),
					detections.get(key)?.detection,
				);
			}),
		);
	}

	async #beforeDeadline(resolving: Promise<VersionResult>, { language, locale }: EpisodeVersion) {
		const deadlineMs = this.#deadlineMs;
		const stop = new AbortController();
		let named: string = language;

		if (locale) {
			named = `${language} (${locale})`;
		}

		const gaveUp = async (): Promise<VersionResult> => {
			await attempt(
				sleep(deadlineMs, undefined, {
					signal: stop.signal,
				}),
			);

			// Counts as listed, so the failure reads as "try again" rather than "no such
			// episode".
			return {
				attempts: [
					{
						provider: "all",
						reason: `${named}: no answer within ${deadlineMs / second} seconds`,
					},
				],
				listed: true,
				version: null,
			};
		};

		try {
			return await Promise.race([resolving, gaveUp()]);
		} finally {
			stop.abort();
		}
	}

	async #availableTracks(videos: ProviderVideo[]) {
		const tracks = await readTracks(videos, this.#dependencies.readSubtitle);

		await Promise.all(
			Resolution.#entries(videos).map(async ({ track, video }) => {
				const cues = tracks.get(track.url)?.cues;

				if (cues) {
					if (cues.length === 0) {
						tracks.delete(track.url);
					}

					return;
				}

				if (!isServedSubtitle(track)) {
					return;
				}

				const available = await this.#dependencies.canFetchStream(
					track.url,
					video.headers,
					playlistHostMirrors(track.url, video.url, video.mirrors),
				);

				if (!available) {
					tracks.delete(track.url);
				}
			}),
		);

		return tracks;
	}

	#media(videos: ProviderVideo[], tokenUrl: StreamUrl, tracks: Map<string, ReadTrack>) {
		const qualityRank: Record<StreamQuality, number> = {
			"1080p": 1,
			"360p": 4,
			"480p": 3,
			"720p": 2,
			auto: 0,
		};

		const accountId = this.#accountId;

		const sources = [...videos]
			.toSorted((left, right) => qualityRank[left.quality] - qualityRank[right.quality])
			.map((video) => {
				let kind: StreamTargetKind = "file";

				if (video.format === "hls") {
					kind = "playlist";
				}

				return {
					format: video.format,
					quality: video.quality,
					url: tokenUrl(video.url, kind, video.headers, {
						accountId,
						mirrors: video.mirrors,
					}),
				};
			});

		return {
			sources,
			subtitles: this.#subtitles(Resolution.#entries(videos), tracks),
		};
	}

	#subtitles(served: ServedTrack[], tracks: Map<string, ReadTrack>) {
		/** How a subtitle menu names each kind after the language; dialogue goes unnamed. */
		const kindLabels: Partial<Record<SubtitleKind, string>> = {
			captions: "CC",
			signs: "Signs",
		};

		const accountId = this.#accountId;
		const subtitles = new Map<string, PlaybackSubtitle>();
		const variants = new Map<string, number>();

		const languages = served.map(({ track }) => track.language);

		for (const { track, video, shifts, fromSub } of served) {
			if (subtitles.has(track.url) || !tracks.has(track.url)) {
				continue;
			}

			// Provider labels travel across episodes. Identically named files use
			// their order within that label, independent of the signed proxy URL.
			const key = JSON.stringify([!!shifts, track.language, track.label]);
			const occurrence = (variants.get(key) ?? 0) + 1;
			variants.set(key, occurrence);

			const kind = tracks.get(track.url)?.kind ?? null;
			const language = new LanguageTag(track.language).nameAmong(languages) ?? track.label;
			let named: string | undefined;

			if (kind) {
				named = kindLabels[kind];
			}

			const generated = isGeneratedSubtitle(track.label);

			// A track's name in a subtitle menu: its language, its kind unless
			// dialogue, and whether AI made it, as `English (CC)`,
			// `Portuguese (Brazil, CC)` or `English (AI)`.
			let label = language;

			if (named) {
				label = Menu.qualify(label, named);
			}

			if (generated) {
				label = Menu.qualify(label, "AI");
			}

			if (fromSub) {
				label = Menu.qualify(label, "Translation");
			}

			let script: PlaybackSubtitle["script"] = null;

			if (track.script) {
				const mirrors = playlistHostMirrors(track.script.url, video.url, video.mirrors);

				script = {
					fonts: this.#tokenUrl(track.script.url, "fonts", video.headers, {
						accountId,
						fonts: track.script.fonts,
						mirrors,
					}),
					url: this.#tokenUrl(track.script.url, "script", video.headers, {
						accountId,
						mirrors,
						shifts,
					}),
				};
			}

			subtitles.set(track.url, {
				default: false,
				format: track.format,
				generated,
				kind,
				label,
				language: track.language,
				script,
				url: this.#tokenUrl(track.url, "subtitle", video.headers, {
					accountId,
					mirrors: playlistHostMirrors(track.url, video.url, video.mirrors),
					shifts,
				}),
				variant: `${createHash("sha256").update(key).digest("hex")}:${occurrence}`,
			});
		}

		return [...subtitles.values()];
	}

	async #version(
		{ language, locale }: EpisodeVersion,
		anilistEpisode: number,
		unitsOf: (provider: StreamProvider) => Promise<ProviderUnit[]>,
	): Promise<VersionResult> {
		const audioLabels: Record<ContentLanguage, string> = {
			dub: "Dub",
			raw: "Raw",
			sub: "Sub",
		};

		const dependencies = this.#dependencies;
		const tokenUrl = this.#tokenUrl;
		const attempts: ProviderAttempt[] = [];
		let named: string = language;

		if (locale) {
			named = `${language} (${locale})`;
		}

		const fail = (provider: StreamProvider, reason: string) =>
			attempts.push({
				provider: provider.id,
				reason: `${named}: ${reason}`,
			});

		let hardsubbed:
			| {
					version: PlaybackMedia;
					videos: ProviderVideo[];
					tracks: Map<string, ReadTrack>;
			  }
			| undefined;

		/** How long a provider may still take to list the episode once another has it. */
		const listGraceMs = 2 * second;

		const asked = dependencies.providers.filter(
			(provider) =>
				provider.locale === servedLocale && (locale === null || provider.locale === locale),
		);

		const { promise: graceOver, resolve: endGrace } = Promise.withResolvers<null>();

		// Providers are asked for their episode lists at once; the lists are
		// kept in priority order. One left behind still stores its list for the
		// next play.
		const unitLists = await Promise.all(
			asked.map(async (provider) => {
				const units = await Promise.race([attempt(unitsOf(provider)), graceOver]);

				if (units?.data?.some((unit) => unit.number === anilistEpisode)) {
					void sleep(listGraceMs, null, { ref: false }).then(endGrace);
				}

				return units;
			}),
		);

		const candidates: {
			provider: StreamProvider;
			unit: ProviderUnit;
		}[] = [];

		for (const [index, provider] of asked.entries()) {
			const units = unitLists[index];

			if (!units) {
				fail(provider, "Took too long to list its episodes");
				continue;
			}

			if (units.error) {
				fail(provider, units.error.message);
				continue;
			}

			const unit = units.data.find((candidate) => candidate.number === anilistEpisode);

			if (unit) {
				candidates.push({
					provider,
					unit,
				});
			} else {
				fail(provider, "Episode not listed");
			}
		}

		const listed = candidates.length > 0;

		// A dub's playlist can carry every audio language, the original first;
		// the proxy makes the dub's the one players start with.
		let versionUrl = tokenUrl;

		if (language === "dub") {
			versionUrl = (url, kind, headers, options) => {
				if (kind !== "playlist") {
					return tokenUrl(url, kind, headers, options);
				}

				return tokenUrl(url, kind, headers, {
					...options,
					audio: servedLocale,
				});
			};
		}

		const fromProvider = async (provider: StreamProvider, unit: ProviderUnit) => {
			const resolved = await attempt(provider.resolveStream(unit.id, language));

			if (resolved.error) {
				fail(provider, resolved.error.message);

				return null;
			}

			const stream = resolved.data;

			const probes = await probeVideos(stream.videos, dependencies);

			if (!probes.some((probe) => probe !== null)) {
				fail(provider, "Video host cannot be reached");

				return null;
			}

			if (language === "dub" && !hasDubAudio(probes)) {
				fail(provider, `No audio in ${servedLocale}`);

				return null;
			}

			let tracks = await this.#availableTracks(stream.videos);

			const read = {
				tracks,
				videos: stream.videos,
			};

			const script = Resolution.#fullestEnglish(read);

			// A dub's are measured against the sub's instead, once both are resolved.
			if (language === "sub" && script) {
				tracks = Resolution.#withSigns(read, script);
			}

			const media = this.#media(stream.videos, versionUrl, tracks);

			// A sub with no listed English track has burned-in dialogue. One with
			// broken files needs another provider.
			const missingEnglish =
				language === "sub" &&
				stream.videos.some((video) => video.subtitles.some(isServedSubtitle)) &&
				!media.subtitles.some(isServedSubtitle);

			if (missingEnglish) {
				fail(provider, "English subtitles cannot be fetched");

				return null;
			}

			let subtitles: PlaybackSubtitle[] = [];

			if (language === "sub") {
				subtitles = new Menu(media.subtitles).ordered(language);
			} else if (language === "dub") {
				subtitles = new Menu(media.subtitles.filter((track) => track.format === "vtt")).ordered(
					language,
				);
			}

			const version = {
				audio: language,
				hardsub: language === "sub" && !media.subtitles.some(isServedSubtitle),
				label: audioLabels[language],
				locale,
				provider: provider.id,
				skip_segments: stream.skipSegments,
				sources: media.sources,
				subtitles,
			};

			// A sub without English tracks has them burned in. Later providers may
			// serve tracks, which players can style and turn off, so they are tried
			// first, and this one is kept to fall back on.
			if (version.hardsub) {
				fail(provider, "Subtitles are burned in");
				hardsubbed ??= {
					tracks,
					version,
					videos: stream.videos,
				};

				return null;
			}

			return {
				tracks,
				version,
				videos: stream.videos,
			};
		};

		// Providers whose list has the version are asked in turn, so a later one
		// is asked only when an earlier one fails.
		const lists = ({ unit }: (typeof candidates)[number]) =>
			!unit.languages || unit.languages.includes(language);

		const foundInOrder = await sequence.first(candidates.filter(lists), ({ provider, unit }) =>
			fromProvider(provider, unit),
		);

		if (foundInOrder) {
			return {
				...foundInOrder,
				attempts,
				listed,
			};
		}

		// The rest are asked at once, since most leave the version out because
		// they do not have it: an episode without a dub then costs one round trip
		// rather than one per provider. The first in priority order that has it wins.
		const unlisted = candidates.filter((candidate) => !lists(candidate));

		const resolved = await Promise.all(
			unlisted.map(({ provider, unit }) => fromProvider(provider, unit)),
		);

		const found = resolved.find((result) => result !== null);

		if (found) {
			return {
				...found,
				attempts,
				listed,
			};
		}

		return {
			...hardsubbed,
			attempts,
			listed,
			version: hardsubbed?.version ?? null,
		};
	}

	#borrow(
		source: VersionResult,
		target: PlaybackMedia,
		shifts: TimelineShift[],
		offered = new Set<string>(),
	) {
		const { videos, tracks } = source;

		if (!videos || !tracks) {
			return [];
		}

		const missing = Resolution.#entries(videos).filter(({ track }) => {
			if (track.format !== "vtt") {
				return false;
			}

			if (offered.has(track.url)) {
				return true;
			}

			const language = new LanguageTag(track.language);

			// Signs go only to a dub without its own; a sub's dialogue track already shows them.
			if (tracks.get(track.url)?.kind === "signs") {
				return (
					target.audio === "dub" &&
					!target.subtitles.some((other) => other.kind === "signs" && language.is(other.language))
				);
			}

			// An AI transcript is no reason to go without a script a person wrote.
			return !target.subtitles.some(
				(other) => other.kind !== "signs" && !other.generated && language.is(other.language),
			);
		});

		return this.#subtitles(
			missing.map((entry) => ({
				...entry,
				fromSub: source.version?.audio === "sub",
				shifts,
			})),
			tracks,
		);
	}
}

export const probeSubtitleLanguages = async (
	request: PlaybackRequest,
	dependencies: PlaybackDependencies = live,
) => {
	const parsed = PlaybackRequestSchema.parse(request);
	const resolution = new Resolution(() => "", "", playbackDeadlineMs, dependencies);
	const results = await resolution.versions(parsed);
	await resolution.shareSubtitles(results);

	const languages = subtitleLanguagesOf(
		results.flatMap(({ version }) => {
			if (version) {
				return [version];
			}

			return [];
		}),
	);

	await dependencies.recordSubtitleLanguages(parsed.seriesId, languages);

	return languages;
};

export const streams = {
	async resolve(
		request: PlaybackRequest,
		options: PlaybackOptions,
		dependencies: PlaybackDependencies = live,
	): Promise<Playback> {
		const parsed = PlaybackRequestSchema.safeParse(request);

		if (!parsed.success) {
			throw new InvalidInputError("Invalid playback request", {
				cause: parsed.error,
			});
		}

		const { seriesId, episode } = parsed.data;
		// Taken before any token is made, so every token outlives it.
		const expiresAt = new Date(Date.now() + tokenLifetimeMs).toISOString();

		const tokenUrl: StreamUrl = (...token) =>
			`${options.streamBaseUrl.replace(/\/$/u, "")}/${encodeURIComponent(dependencies.createStreamToken(...token))}`;

		// Each playlist is read once per playback, by the probe that picks a
		// provider, the warm-up, aligning a dub to its sub, and the length check of
		// skip segments; an episode's sub and dub often share one. A read that
		// failed is not kept, so the next asks again.
		const playlists = new Map<string, Promise<Playlist>>();

		const excluded = new Set(options.excludeProviders);

		const readOnce: PlaybackDependencies = {
			...dependencies,
			providers: dependencies.providers.filter((provider) => !excluded.has(provider.id)),
			readPlaylist: (url, headers, readOptions) => {
				const kept = playlists.get(url);

				if (kept) {
					return kept;
				}

				const read = dependencies.readPlaylist(url, headers, readOptions);
				playlists.set(url, read);
				read.catch(() => playlists.delete(url));

				return read;
			},
		};

		const resolution = new Resolution(
			tokenUrl,
			options.accountId,
			options.deadlineMs ?? playbackDeadlineMs,
			readOnce,
		);

		const results = await resolution.versions(parsed.data);

		// The first version is the one played by default, so its first segments are
		// loaded while the rest of the playback is put together and the player starts.
		const defaultVideo = results
			.find((result) => result.version)
			?.videos?.find((candidate) => candidate.format === "hls");

		if (defaultVideo) {
			void attempt(dependencies.warmStream(defaultVideo, readOnce.readPlaylist));
		}

		await resolution.shareSubtitles(results);
		await resolution.settleSkips(results);

		const media = results.flatMap((result) => {
			if (result.version) {
				return [result.version];
			}

			return [];
		});

		if (media.length > 0) {
			await dependencies.recordSubtitleLanguages(seriesId, subtitleLanguagesOf(media));

			return {
				episode,
				expiresAt,
				media,
				seriesId,
			};
		}

		if (!results.some((result) => result.listed)) {
			throw new UnknownEpisodeError(seriesId, episode);
		}

		throw new PlaybackUnavailableError(
			seriesId,
			episode,
			results.flatMap((result) => result.attempts),
		);
	},

	async started(
		request: PlaybackRequest,
		dependencies: Pick<PlaybackDependencies, "requestSkipDetection"> = live,
	) {
		const { seriesId, episode } = PlaybackRequestSchema.parse(request);

		// The next episode's segments are then settled before it is played.
		await Promise.all(
			[episode, episode + 1].map((number) =>
				dependencies.requestSkipDetection({
					ahead: true,
					episode: number,
					seriesId,
				}),
			),
		);
	},

	async videos(request: PlaybackRequest, dependencies: PlaybackDependencies = live) {
		const parsed = PlaybackRequestSchema.parse(request);
		const resolution = new Resolution(() => "", "", playbackDeadlineMs, dependencies);
		const results = await resolution.versions(parsed);

		return results.flatMap(({ version, videos }) => {
			if (version && videos) {
				return [
					{
						audio: version.audio,
						videos,
					},
				];
			}

			return [];
		});
	},
};
