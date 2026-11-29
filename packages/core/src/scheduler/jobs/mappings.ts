import { sequence } from "@sora/shared";
import type { Task } from "graphile-worker";

import { mappings } from "../../series/mapping";
import { scheduleRefresh } from "../queue";

/** The graphile-worker task that matches mappings again after a matching change; see {@link rematchOutdated}. */
export const rematchOutdatedTask = "rematch-outdated-mappings";

/**
 * Has a few mappings an older version of the matching made (see
 * `matchingVersion`) matched again, and their stored series laid out again
 * behind everything current. An entry with no series of its own, such as a
 * prequel only matched for its sequel, is matched again when something
 * lays it out next.
 *
 * Every ten minutes this works through the 12,520 mappings of 2026-11-29 in
 * about nine days, so a version change never floods AniList, TMDB or the
 * queue. Once every mapping is current, a run only reads the database.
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
