import { attempt } from "@sora/shared";
import type { Task } from "graphile-worker";
import { z } from "zod";

import { UnknownEpisodeError, UnknownSeriesError } from "../../errors";
import { probeSubtitleLanguages } from "../../playback/streams/resolve";
import { recordSubtitleLanguages } from "../../playback/streams/subtitle-languages";
import { parseInput } from "../payload";

export const probeLanguages: Task = async (payload, helpers) => {
	const { seriesId } = parseInput(
		z.object({
			seriesId: z.string().min(1),
		}),
		payload,
	);

	const { data, error } = await attempt(
		probeSubtitleLanguages({
			episode: 1,
			seriesId,
		}),
		UnknownEpisodeError,
		UnknownSeriesError,
	);

	if (error instanceof UnknownEpisodeError) {
		await recordSubtitleLanguages(seriesId, []);
	}

	if (error) {
		helpers.logger.info(`No subtitles to look at for ${seriesId}: ${error.message}`);

		return;
	}

	helpers.logger.info(`${seriesId} has subtitles in ${data.join(", ") || "no language"}`);
};
