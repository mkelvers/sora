import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { sequence } from "@sora/shared";

import { isServedSubtitle } from "../providers/registry";
import { readSubtitle } from "../proxy/proxy";
import { mirrorsFor } from "../proxy/upstream";
import { subAndDub, timelineShifts } from "../streams/resolve";
import { isGeneratedSubtitle } from "../streams/subtitle-kind";
import { subtitleKinds } from "../streams/subtitle-kinds";
import { extract, SubtitleRefinementError } from "./audio";
import { retimeCues } from "./refine";
import type { Refinement } from "./refine";
import { transcribe, transcriptWords } from "./speech";
import { refinementKey } from "./store";
import { readCues } from "./vtt";

/**
 * Listens to an episode's dub and finds when each line of the sub's English
 * subtitles is said; see {@link retimeCues}.
 *
 * A dub with its own English AI transcript, as some of AniKoto's have, is
 * read from that, which takes a moment. Any other dub's audio is downloaded
 * and transcribed, which takes minutes of a processor and needs
 * `SUBTITLE_ALIGNMENT_PYTHON`.
 *
 * @param key - What {@link refinementKey} gave the pair of encodes the request
 *   was made for. The pair may have changed since, such as when a provider
 *   went down, and then nothing is stored under it.
 * @returns `null` when the dub's speech does not match the sub's script.
 * @throws {SubtitleRefinementError} when the episode cannot be streamed
 *   in both versions right now, or a dub without a transcript cannot be read
 *   or transcribed.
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

	const kinds = await subtitleKinds(sub);

	const tracks = sub
		.flatMap((video) =>
			video.subtitles
				.filter(
					(track) =>
						isServedSubtitle(track) && track.format === "vtt" && !isGeneratedSubtitle(track.label),
				)
				.map((track) => ({
					track,
					video,
				})),
		)
		.filter(({ track }) => (kinds.get(track.url) ?? "dialogue") === "dialogue");

	/** The cues of the sub's English dialogue track a person wrote, or none when it has no such track. */
	const dialogue = await sequence.first(tracks, async ({ track, video }) => {
		const content = await readSubtitle(track.url, video.headers, mirrorsFor(track.url, video.url));

		if (!content) {
			return;
		}

		return readCues(content);
	});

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

	if (transcript) {
		return retimeCues(cues, transcriptWords(transcript), picture);
	}

	const directory = await mkdtemp(path.join(tmpdir(), "sora-dub-"));

	try {
		const audio = path.join(directory, "audio.wav");
		await extract(dubVideo.url, dubVideo.headers, audio);

		return retimeCues(cues, await transcribe(audio), picture);
	} finally {
		await rm(directory, {
			force: true,
			recursive: true,
		});
	}
};
