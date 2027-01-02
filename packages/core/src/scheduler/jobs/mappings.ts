import { sequence } from "@sora/shared";
import type { Task } from "graphile-worker";

import { aniKotoCatalog } from "../../playback/providers/anikoto-catalog";
import { mappings } from "../../series/mapping";
import { scheduleRefresh } from "../queue";

/** The graphile-worker task that matches mappings again after a matching change; see {@link rematchOutdated}. */
export const rematchOutdatedTask = "rematch-outdated-mappings";

export const rematchOutdated = async (
	_payload: Parameters<Task>[0],
	helpers: Pick<Parameters<Task>[1], "logger">,
) => {
	/** How many mappings of each kind one run matches again; with a run every ten minutes, 1,440 a day. */
	const batchSize = 10;

	const expired = await mappings.expireOutdated(batchSize);
	await sequence.all(expired, (anilistId) => scheduleRefresh(anilistId, "backfill"));

	if (expired.length > 0) {
		helpers.logger.info(`Matching ${expired.length} outdated mappings again`);
	}

	const misfiled = await aniKotoCatalog.dropMisfiled(batchSize);
	// Storing an entry without an episode list looks it up on AniKoto again.
	await sequence.all(misfiled, (anilistId) => scheduleRefresh(anilistId, "backfill"));

	if (misfiled.length > 0) {
		helpers.logger.info(
			`Matching anime ${misfiled.join(", ")} again, which were matched to another anime's AniKoto series`,
		);
	}
};
