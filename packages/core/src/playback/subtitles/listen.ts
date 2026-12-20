import { heavyWork } from "../../heavy-work";
import { isServedSubtitle } from "../providers/registry";
import { readSubtitle } from "../proxy/proxy";
import { largestSubtitleBytes } from "../proxy/upstream";
import { subAndDub, timelineShifts } from "../streams/resolve";
import { isGeneratedSubtitle } from "../streams/subtitle-kind";
import { readTracks } from "../streams/subtitle-tracks";
import { readAudio, YieldedError } from "./download";
import { retimeCues } from "./refine";
import { refinementKey } from "./store";
import type { Cue } from "./vtt";
import { whisper } from "./whisper";

/**
 * The episode's sub and dub could not both be streamed, or the sub's English
 * subtitles could not be read, so its dub was not listened to.
 */
export class SubtitleRefinementError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "SubtitleRefinementError";
	}
}

/**
 * The cues of a dialogue track that can be said, in the order they show:
 * those with at least three letters outside their markup. A track converted from styled
 * subtitles can carry an animated sign as thousands of one-letter cues, and
 * its drawings as cues of drawing commands; Solo Leveling's first episode
 * has 3,688 cues, of which 340 are lines. Left among the lines, they keep
 * lines apart that are said one after the other, and nothing matches.
 * Lines this leaves out, such as "Oh!", still move with the rest of the
 * track; see `Refinement.shifts`.
 */
export const spokenCues = (cues: Cue[]) => {
	const fewestLetters = 3;

	return cues
		.filter(
			(cue) =>
				(cue.text.replaceAll(/<[^>]*>/gu, "").match(/\p{L}/gu) ?? []).length >= fewestLetters,
		)
		.toSorted((left, right) => left.start - right.start);
};

/** What `hearDub` streams, reads and hears with; tests give their own. */
export interface ListeningDependencies {
	subAndDub: typeof subAndDub;
	readTracks: typeof readTracks;
	timelineShifts: typeof timelineShifts;
	readAudio: typeof readAudio;
	untilAllowed: (signal?: AbortSignal) => Promise<void>;
	whisper: Pick<typeof whisper, "transcribe">;
}

/**
 * Finds when each line of the sub's English subtitles is said in an
 * episode's dub, by hearing the dub's audio with whisper.cpp; see
 * {@link retimeCues}. Nothing of the audio is kept.
 *
 * A dub that needs hearing first waits for the battery and memory; see
 * {@link heavyWork}. `keepGoing` is asked after that wait, and now and then
 * while the audio downloads, whether to go on; see {@link readAudio}. `signal` gives up on hearing it.
 *
 * @returns `null` if the dub supplies English dialogue. Otherwise, what identifies the pair of encodes (see {@link refinementKey}),
 *   where their lines go, `null` when the dub's speech does not match the
 *   sub's script or the sub has too few lines to tell, how many bytes of
 *   audio were downloaded, and how many seconds of sound the dub lacks.
 * @throws {SubtitleRefinementError} when the episode cannot be streamed in
 *   both versions right now, or the sub's English subtitles cannot be read.
 * @throws {StreamUpstreamError} when a playlist cannot be read to align the
 *   two encodes' pictures.
 * @throws {YieldedError} when `keepGoing` says to stop.
 * @throws {TranscriptionError} when whisper.cpp cannot hear the audio.
 * @throws {Error} when the dub's audio cannot be read, or the signal's
 *   reason once `signal` is aborted.
 */
export const hearDub = async (
	request: {
		seriesId: string;
		episode: number;
	},
	options: {
		keepGoing: () => Promise<boolean>;
		signal?: AbortSignal;
	},
	dependencies: ListeningDependencies | null = null,
) => {
	const tools = dependencies ?? {
		readAudio,
		readTracks,
		subAndDub,
		timelineShifts,
		untilAllowed: (signal) => heavyWork.untilAllowed(signal),
		whisper,
	};

	/** A track with fewer lines than this is not a script to match speech against. */
	const minimumCues = 40;

	// Resolving the streams, reading the subtitles and aligning the pictures
	// take no signal, but each takes seconds; the signal is checked after each.
	const { hasDubDialogue } = await tools.subAndDub(request);
	options.signal?.throwIfAborted();

	if (hasDubDialogue) {
		return null;
	}

	await tools.untilAllowed(options.signal);

	if (!(await options.keepGoing())) {
		throw new YieldedError("Someone started streaming");
	}

	// The wait can outlast the URLs found before it.
	const { sub, dub } = await tools.subAndDub(request);
	options.signal?.throwIfAborted();

	const subVideo = sub?.find((video) => video.format === "hls");
	const dubVideo = dub?.find((video) => video.format === "hls");

	const unstreamable = !sub || !dub || !subVideo || !dubVideo;

	if (unstreamable) {
		throw new SubtitleRefinementError("The sub and the dub cannot both be streamed");
	}

	const key = refinementKey(subVideo.url, dubVideo.url);

	/** The sub's videos with only the English tracks a person wrote. */
	const written = sub.map((video) => ({
		...video,
		subtitles: video.subtitles.filter(
			(track) =>
				isServedSubtitle(track) && track.format === "vtt" && !isGeneratedSubtitle(track.label),
		),
	}));

	const read = await tools.readTracks(written, (url, headers, mirrors) =>
		readSubtitle(url, headers, mirrors, largestSubtitleBytes),
	);

	options.signal?.throwIfAborted();

	const kindOf = (track: { url: string }) => read.get(track.url)?.kind ?? null;

	// A track whose kind is unclear may be dialogue, or signs and songs with
	// more cues than the dialogue, so one known to be dialogue goes first.
	const tracks = written
		.flatMap((video) => video.subtitles)
		.filter((track) => (kindOf(track) ?? "dialogue") === "dialogue")
		.toSorted(
			(left, right) => Number(kindOf(right) === "dialogue") - Number(kindOf(left) === "dialogue"),
		);

	const dialogue = tracks.map((track) => read.get(track.url)?.cues).find(Boolean);

	// A track that could not be read this time may be read next time; only
	// one that was read is judged to have too few lines.
	if (!dialogue && tracks.length > 0) {
		throw new SubtitleRefinementError("The sub's English subtitles could not be read");
	}

	const cues = spokenCues(dialogue ?? []);

	if (cues.length < minimumCues) {
		return {
			downloaded: 0,
			key,
			missingSeconds: 0,
			refinement: null,
		};
	}

	// Aligned before the audio downloads, which takes minutes, so the
	// playlists are read as they were found.
	const picture = await tools.timelineShifts(sub, dub);
	options.signal?.throwIfAborted();
	const audio = await tools.readAudio(dubVideo, options);
	const words = await tools.whisper.transcribe(audio.wav, options.signal);

	return {
		downloaded: audio.downloaded,
		key,
		missingSeconds: audio.missingSeconds,
		refinement: retimeCues(cues, words, picture),
	};
};
