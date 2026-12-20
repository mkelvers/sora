import { sequence } from "@sora/shared";
import type { Task } from "graphile-worker";

import { hints } from "../../series/hints";
import { mappings } from "../../series/mapping";
import { scheduleRefresh } from "../queue";

/** The graphile-worker task that keeps the TMDB hints current. */
export const syncTmdbTask = "sync-tmdb-hints";

/** Matches entries again when their hint changed, unless they already map to a hinted title. */
export const syncTmdb: Task = async (_payload, helpers) => {
	const changed = await hints.sync();
	const expired = await mappings.expireAgainstHints(changed);
	await sequence.all(expired, (anilistId) => scheduleRefresh(anilistId, "backfill"));

	helpers.logger.info(
		`${changed.length} TMDB hints changed; matching ${expired.length} entries again`,
	);
};
