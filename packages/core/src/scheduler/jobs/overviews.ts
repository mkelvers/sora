import { sequence } from "@sora/shared";
import { and, asc, eq, exists, or, sql } from "drizzle-orm";
import type { Task } from "graphile-worker";

import { db } from "../../database/client";
import { series, titleEpisode } from "../../database/schema/series";
import { scheduleRefresh } from "../queue";

/** The graphile-worker task that lays out series again whose stored overview is broken. */
export const correctBrokenTask = "correct-broken-overviews";

export const correctBroken = async (
	_payload: Parameters<Task>[0],
	{ logger }: Pick<Parameters<Task>[1], "logger">,
) => {
	/** Layouts one run queues, so they never crowd out other work. */
	const batchSize = 50;

	const htmlCode = "&#?[[:alnum:]]+;";

	// Cut off after an abbreviation taken for the end of a sentence. "Jr." is left out, since whole
	// overviews end with it too.
	const cutOff = String.raw`(^|[^[:alpha:]-])(a\.k\.a|Capt|Dir|Dr|i\.e|lit|Mrs?|Prof|Sr|St|vs)\.$`;

	const broken = await db
		.select({
			anilistId: series.anilistId,
		})
		.from(series)
		.where(
			and(
				or(
					sql`${series.overview} ~ ${htmlCode}`,
					sql`${series.overview} ~ ${cutOff}`,
					exists(
						db
							.select()
							.from(titleEpisode)
							.where(
								and(
									eq(titleEpisode.seriesId, series.id),
									sql`${titleEpisode.overview} ~ ${htmlCode}`,
								),
							),
					),
				),
				// An overview that stays broken is tried again once a day, not on every run.
				sql`${series.laidOutAt} < now() - interval '1 day'`,
			),
		)
		.orderBy(asc(series.laidOutAt))
		.limit(batchSize);

	await sequence.all(broken, (row) => scheduleRefresh(row.anilistId, "backfill"));

	if (broken.length > 0) {
		logger.info(`Queued ${broken.length} series with a broken overview to be laid out again`);
	}
};
