import { sequence } from "@sora/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { Task } from "graphile-worker";

import { timetables } from "../../animeschedule/timetable";
import { db } from "../../database/client";
import { animeSearch } from "../../database/schema/catalog";
import { http } from "../../playback/providers/registry";
import { store } from "../../series/store";
import { scheduleSeriesStore } from "../queue";

/** The graphile-worker task that keeps AnimeSchedule's timetable stored for the release calendar. */
export const syncWeeksTask = "sync-timetables";

/**
 * Stores AnimeSchedule's timetable from last week to next week (see
 * {@link timetables.sync}) and queues each AniList entry in it that no
 * stored series holds yet and the search index serves, so its episodes join
 * the release calendar once stored.
 *
 * Runs hourly, as episodes are delayed and moved: about 72 requests to
 * AnimeSchedule a day, plus one for each show it has not seen before.
 */
export const syncWeeks: Task = async (_payload, helpers) => {
	const anilistIds = await timetables.sync(http);
	const stored = await store.ids(anilistIds);
	const missing = anilistIds.filter((anilistId) => !stored.has(anilistId));

	// Only entries the search index holds and Sora serves: AnimeSchedule lists
	// adult shows and entries AniList has deleted, which the store refuses,
	// and each would be queued again every hour. A new entry joins the index
	// within the hour.
	let servable: number[] = [];

	if (missing.length > 0) {
		const rows = await db
			.select({
				anilistId: animeSearch.anilistId,
			})
			.from(animeSearch)
			.where(and(inArray(animeSearch.anilistId, missing), eq(animeSearch.isAdult, false)));

		servable = rows.map((row) => row.anilistId);
	}

	await sequence.all(servable, (anilistId) => scheduleSeriesStore(anilistId, "backfill"));

	helpers.logger.info(
		`Stored AnimeSchedule's timetable for ${anilistIds.length} AniList entries; queued ${servable.length} of the ${missing.length} not stored yet`,
	);
};
