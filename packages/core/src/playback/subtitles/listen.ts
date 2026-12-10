import { sequence } from "@sora/shared";

import { isServedSubtitle } from "../providers/registry";
import { readSubtitle } from "../proxy/proxy";
import { mirrorsFor } from "../proxy/upstream";
import { subAndDub, timelineShifts } from "../streams/resolve";
import { isGeneratedSubtitle } from "../streams/subtitle-kind";
import { readTracks } from "../streams/subtitle-tracks";
import { retimeCues } from "./refine";
import type { Refinement } from "./refine";
import { transcriptWords } from "./speech";
import { refinementKey } from "./store";
import { readCues } from "./vtt";

/** The episode's sub and dub, or the dub's transcript, could not be read to retime its subtitles. */
export class SubtitleRefinementError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "SubtitleRefinementError";
	}
}

/**
 * Finds when each line of the sub's English subtitles is said in an
 * episode's dub, from the dub's own English AI transcript, as some of
 * AniKoto's dubs carry; see {@link retimeCues}.
 *
 * @param key - What {@link refinementKey} gave the pair of encodes the request
 *   was made for. The pair may have changed since, such as when a provider
 *   went down, and then nothing is stored under it.
 * @returns `null` when the dub's speech does not match the sub's script.
 * @throws {SubtitleRefinementError} when the episode cannot be streamed
 *   in both versions right now, or its dub has no transcript to read.
 */
export const hearDub = async (
	request: {
		seriesId: string;
		episode: number;
	},
	key: string,
): Promise<Refinement | null> => {
	/** A track with fewer cues than this is not a script to match speech against. */
	const minimumCues = 40;

	const { sub, dub } = await subAndDub(request);
	const subVideo = sub?.find((video) => video.format === "hls");
	const dubVideo = dub?.find((video) => video.format === "hls");

	const unstreamable = !sub || !dub || !subVideo || !dubVideo;

	if (unstreamable) {
		throw new SubtitleRefinementError("The sub and the dub cannot both be streamed");
	}

	if (refinementKey(subVideo.url, dubVideo.url) !== key) {
		throw new SubtitleRefinementError("The streams changed since the request");
	}

	const read = await readTracks(sub);

	/** The cues of the sub's English dialogue track a person wrote, or none when it has no such track. */
	const dialogue = sub
		.flatMap((video) => video.subtitles)
		.filter(
			(track) =>
				isServedSubtitle(track) &&
				track.format === "vtt" &&
				!isGeneratedSubtitle(track.label) &&
				(read.get(track.url)?.kind ?? "dialogue") === "dialogue",
		)
		.map((track) => read.get(track.url)?.cues)
		.find(Boolean);

	const cues = dialogue ?? [];

	if (cues.length < minimumCues) {
		return null;
	}

	const transcripts = dub.flatMap((video) =>
		video.subtitles
			.filter(
				(track) =>
					track.format === "vtt" && isServedSubtitle(track) && isGeneratedSubtitle(track.label),
			)
			.map((track) => ({
				track,
				video,
			})),
	);

	const [picture, transcript] = await Promise.all([
		timelineShifts(sub, dub),
		sequence.first(transcripts, async ({ track, video }) => {
			const content = await readSubtitle(
				track.url,
				video.headers,
				mirrorsFor(track.url, video.url),
			);

			if (!content) {
				return;
			}

			return readCues(content);
		}),
	]);

	if (!transcript) {
		throw new SubtitleRefinementError("The dub has no transcript to read");
	}

	return retimeCues(cues, transcriptWords(transcript), picture);
};
