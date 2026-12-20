import { attempt, sequence } from "@sora/shared";
import type { Task } from "graphile-worker";
import { z } from "zod";

import { catalog } from "../../catalog/queries/anime";
import { UnknownEpisodeError, PlaybackUnavailableError, UnknownSeriesError } from "../../errors";
import { findSongs, listenToSong } from "../../playback/skips/detect";
import type { ListenedSong } from "../../playback/skips/detect";
import {
	episodeDetectionKey,
	loadDetections,
	isDue,
	saveDetection,
	videoKey,
} from "../../playback/skips/store";
import { songsFor } from "../../playback/skips/themes";
import { streams } from "../../playback/streams/resolve";
import { locate } from "../../series/episodes";
import { parseInput } from "../payload";

const unsettled = {
	ending: null,
	opening: null,
};

/**
 * Looks for AnimeThemes' songs in each video that is due (see `isDue`) and stores only the
 * spans.
 * An unreadable video is stored as looked for no songs, so it waits two weeks instead of being
 * read daily.
 */
export const detectSegments: Task = async (payload, helpers) => {
	const { ahead, ...request } = parseInput(
		z.object({
			ahead: z.boolean().default(false),
			episode: z.number().int().positive(),
			seriesId: z.string().min(1),
		}),
		payload,
	);

	const marker = episodeDetectionKey(request.seriesId, request.episode);

	if (ahead) {
		const markers = await loadDetections([marker]);

		if (!isDue(markers.get(marker))) {
			return;
		}
	}

	const located = await attempt(
		locate(request.seriesId, request.episode),
		UnknownEpisodeError,
		UnknownSeriesError,
	);

	if (located.error) {
		// The episode after a series' last is asked for too.
		return;
	}

	const versions = await attempt(
		streams.videos(request),
		PlaybackUnavailableError,
		UnknownEpisodeError,
	);

	if (versions.error) {
		helpers.logger.info(
			`No video to look at for ${request.seriesId} ${request.episode}: ${versions.error.message}`,
		);

		return;
	}

	const videos = versions.data.flatMap(({ videos: candidates }) => {
		const video = candidates.find((candidate) => candidate.format === "hls");

		if (video) {
			return [
				{
					key: videoKey(video.url),
					video,
				},
			];
		}

		return [];
	});

	const stored = await loadDetections(videos.map(({ key }) => key));
	const due = videos.filter(({ key }) => isDue(stored.get(key)));

	let songs: Awaited<ReturnType<typeof songsFor>> = [];

	if (due.length > 0) {
		songs = await songsFor(await catalog.anime(located.data.anilistId), located.data.number);
	}

	const listened = await sequence.all(songs, async (song) => {
		const { data, error } = await attempt(listenToSong(song));

		if (error) {
			helpers.logger.info(`Could not read ${song.slug} of ${request.seriesId}: ${error.message}`);
		}

		return data;
	});

	const heard = listened.filter((song): song is ListenedSong => song !== undefined);

	await sequence.all(due, async ({ key, video }) => {
		const previous = stored.get(key);

		if (previous && previous.songs >= heard.length) {
			// Nothing new to look for: kept as it was until it is due again.
			await saveDetection(key, previous.detection, previous.songs);

			return;
		}

		if (heard.length === 0) {
			await saveDetection(key, unsettled, 0);

			return;
		}

		const { data: detection, error } = await attempt(findSongs(video, heard));

		if (error) {
			helpers.logger.info(
				`Could not look at ${request.seriesId} ${request.episode}: ${error.message}`,
			);
			await saveDetection(key, unsettled, 0);

			return;
		}

		await saveDetection(key, detection, heard.length);
		helpers.logger.info(
			`${request.seriesId} ${request.episode}: opening ${JSON.stringify(detection.opening)}, ending ${JSON.stringify(detection.ending)}`,
		);
	});

	await saveDetection(marker, unsettled, heard.length);
};
