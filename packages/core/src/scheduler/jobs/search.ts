import { attempt, sequence } from "@sora/shared";
import { and, desc, eq, gte, notExists, or, sql } from "drizzle-orm";
import type { Task } from "graphile-worker";
import { z } from "zod";

import { anilist } from "../../anilist/client";
import { GenresDocument, TagsDocument } from "../../anilist/graphql.generated";
import { zGenresQuery, zTagsQuery } from "../../anilist/validation.generated";
import { currentSeason, nextSeason } from "../../catalog/queries/browse";
import { syncAnime } from "../../catalog/queries/search";
import { config } from "../../config";
import { db } from "../../database/client";
import { animeSearch } from "../../database/schema/catalog";
import { series } from "../../database/schema/series";
import { aniKotoCarries } from "../../series/episodes";
import { shownTitles } from "../../series/shown-title";
import { parseInput } from "../payload";
import { scheduleSeriesStore, seriesStorePriority, storeSeriesTask } from "../queue";
import { checkChangedStatuses } from "./airing";

/** The graphile-worker task that queues popular titles to be stored. */
export const backfillSeriesTask = "backfill-series";

/** The graphile-worker task that keeps the search index current. */
export const syncIndexTask = "sync-search-index";

export const syncIndex: Task = async (rawPayload, helpers) => {
	const payload = parseInput(
		z
			.object({
				full: z.boolean().optional(),
			})
			.nullish(),
		rawPayload,
	);

	const { pages, stored } = await syncAnime({
		full: payload?.full === true,
	});

	helpers.logger.info(`Indexed ${stored} anime from ${pages} AniList pages`);

	// Every series rather than the entries just indexed: a new English title also
	// confirms the titles of its sequels, and matches with TMDB change in between.
	const renamed = await shownTitles.refresh();

	if (renamed > 0) {
		helpers.logger.info(`Renamed ${renamed} series after their titles changed`);
	}

	const checked = await checkChangedStatuses();

	if (checked > 0) {
		helpers.logger.info(`Checking ${checked} series whose status changed on AniList`);
	}

	if (payload?.full === true) {
		const refreshed = await Promise.all([
			attempt(anilist(GenresDocument, {}, zGenresQuery, { maxAgeMs: 0 })),
			attempt(anilist(TagsDocument, {}, zTagsQuery, { maxAgeMs: 0 })),
		]);

		// The index is already stored, and pages keep the lists stored last.
		for (const { error } of refreshed) {
			if (error) {
				helpers.logger.error(`Could not refresh AniList's genres or tags: ${error.message}`);
			}
		}

		await helpers.addJob(backfillSeriesTask, null, {
			priority: -1,
		});
	}
};

export const backfillSeries: Task = async (_payload, helpers) => {
	/**
	 * How popular on AniList an entry must be for {@link backfillSeries} to store
	 * its series ahead of any search. A less popular title is laid out when a
	 * search first finds it instead, within seconds, ahead of all other work;
	 * storing every one of them ahead of time would take AniList's requests for
	 * days.
	 */
	const backfillMinimumPopularity = 1000;

	/** Backfill layouts {@link backfillSeries} keeps queued; more than half an hour of AniList's rate limit lays out. */
	const backfillBatchSize = 200;

	if (!config.preloadTitles) {
		return;
	}

	// Announced titles are rarely popular yet, so the popularity backfill would miss them.
	// Not held to `backfillBatchSize`: two seasons are only a few hundred entries.
	const current = currentSeason();

	const seasonal = await db
		.select({
			anilistId: animeSearch.anilistId,
		})
		.from(animeSearch)
		.where(
			and(
				eq(animeSearch.isAdult, false),
				sql`${animeSearch.format} is distinct from 'MUSIC'`,
				or(
					...[current, nextSeason(current)].map((season) =>
						and(eq(animeSearch.season, season.season), eq(animeSearch.seasonYear, season.year)),
					),
				),
				aniKotoCarries,
				notExists(db.select().from(series).where(eq(series.anilistId, animeSearch.anilistId))),
				sql`not exists (select 1 from graphile_worker.jobs where jobs.key = 'series:' || ${animeSearch.anilistId})`,
			),
		)
		.orderBy(desc(animeSearch.popularity));

	await sequence.all(seasonal, (row) => scheduleSeriesStore(row.anilistId, "backfill"));

	if (seasonal.length > 0) {
		helpers.logger.info(
			`Queued ${seasonal.length} entries of this season and the next to store their series`,
		);
	}

	const [{ queued } = { queued: 0 }] = await db.execute<{ queued: number }>(sql`
    select count(*)::int as queued
    from graphile_worker.jobs
    where task_identifier = ${storeSeriesTask}
      and priority >= ${seriesStorePriority("backfill")}
      and attempts < max_attempts
  `);

	const room = backfillBatchSize - queued;

	if (room <= 0) {
		return;
	}

	const rows = await db
		.select({
			anilistId: animeSearch.anilistId,
		})
		.from(animeSearch)
		.where(
			and(
				eq(animeSearch.isAdult, false),
				gte(animeSearch.popularity, backfillMinimumPopularity),
				sql`${animeSearch.format} is distinct from 'MUSIC'`,
				notExists(db.select().from(series).where(eq(series.anilistId, animeSearch.anilistId))),
				sql`not exists (select 1 from graphile_worker.jobs where jobs.key = 'series:' || ${animeSearch.anilistId})`,
			),
		)
		.orderBy(desc(animeSearch.popularity))
		.limit(room);

	await sequence.all(rows, (row) => scheduleSeriesStore(row.anilistId, "backfill"));

	if (rows.length > 0) {
		helpers.logger.info(`Queued ${rows.length} popular entries to store their series`);
	}
};
