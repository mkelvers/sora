import { sequence } from "@sora/shared";
import type { Task } from "graphile-worker";

import { mappings } from "../../series/mapping";
import { scheduleRefresh } from "../queue";

/** The graphile-worker task that matches mappings again after a matching change; see {@link rematchOutdated}. */
export const rematchOutdatedTask = "rematch-outdated-mappings";

/**
 * Works through outdated mappings a few at a time, so raising `matchingVersion` never floods
 * AniList, TMDB or the queue.
 */
export const rematchOutdated: Task = async (_payload, helpers) => {
	/** How many mappings one run marks; with a run every ten minutes, 1,440 a day. */
	const batchSize = 10;

	const expired = await mappings.expireOutdated(batchSize);
	await sequence.all(expired, (anilistId) => scheduleRefresh(anilistId, "backfill"));

	if (expired.length > 0) {
		helpers.logger.info(`Matching ${expired.length} outdated mappings again`);
	}
};
