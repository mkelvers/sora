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
 * Leaves out cues under three letters. Animated signs can be thousands of those, and keep real
 * lines apart so nothing matches.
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
 * Finds when the dub says each line of the sub's English subtitles. Returns `null` if the dub
 * has its own English dialogue.
 * The shifts are `null` when the speech doesn't match the script.
 * @throws {SubtitleRefinementError} when the episode cannot be streamed in both versions right
 * now, or the sub's English subtitles cannot be read.
 * @throws {StreamUpstreamError} when a playlist cannot be read to align the two encodes'
 * pictures.
 * @throws {YieldedError} when `keepGoing` says to stop.
 * @throws {TranscriptionError} when whisper.cpp cannot hear the audio.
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
