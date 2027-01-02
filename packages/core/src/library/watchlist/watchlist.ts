import { and, desc, eq, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";

import { db } from "../../database/client";
import { episodeProgress, seriesState } from "../../database/schema/library";
import { series } from "../../database/schema/series";
import { WatchlistStatusSchema } from "../../models/library";
import type { WatchlistEntry, WatchlistStatus, WatchlistStatusEntry } from "../../models/library";
import { toCards, titles } from "../../series/queries";
import { clearSeries } from "../state";
import { afterPlayback } from "./status";

export const watchlist = {
	async followEnding(seriesId: string, total: number | null) {
		const episodes = await titles.episodes(seriesId);
		const listed = episodes.map(({ number }) => number);

		// AniList calls a series finished once its finale airs, before AniKoto carries it.
		const isAllOut = listed.length > 0 && Math.max(...listed) >= (total ?? 0);

		if (!isAllOut) {
			return;
		}

		await db
			.update(seriesState)
			.set({
				status: "completed",
				statusChangedAt: sql`now()`,
			})
			.where(
				and(
					eq(seriesState.seriesId, seriesId),
					eq(seriesState.status, "watching"),
					isNull(seriesState.rewatchStartedAt),
					eq(
						db.$count(
							episodeProgress,
							and(
								eq(episodeProgress.userId, seriesState.userId),
								eq(episodeProgress.seriesId, seriesState.seriesId),
								eq(episodeProgress.finished, true),
								eq(episodeProgress.rewatch, false),
								inArray(episodeProgress.episode, listed),
							),
						),
						listed.length,
					),
				),
			);
	},

	async followPlayback(
		userId: string,
		seriesId: string,
		playback: {
			episode: number;
			finished: boolean;
			rewatching: boolean;
		},
	) {
		const [[current], [title], episodes, finished] = await Promise.all([
			db
				.select({
					status: seriesState.status,
				})
				.from(seriesState)
				.where(and(eq(seriesState.userId, userId), eq(seriesState.seriesId, seriesId)))
				.limit(1),
			db
				.select({
					status: series.status,
				})
				.from(series)
				.where(eq(series.id, seriesId))
				.limit(1),
			titles.episodes(seriesId),
			db
				.selectDistinct({
					episode: episodeProgress.episode,
				})
				.from(episodeProgress)
				.where(
					and(
						eq(episodeProgress.userId, userId),
						eq(episodeProgress.seriesId, seriesId),
						eq(episodeProgress.finished, true),
					),
				),
		]);

		const listed = episodes.map(({ number }) => number);
		const watched = new Set([playback.episode, ...finished.map((row) => row.episode)]);

		const outcome = {
			finished: playback.finished,
			hasEnded: title?.status === "FINISHED",
			isLast: playback.episode >= Math.max(...listed),
			playedThrough: listed.length > 0 && listed.every((episode) => watched.has(episode)),
			rewatching: playback.rewatching,
		};

		const next = afterPlayback(current?.status ?? null, outcome);

		// Another request can set the status after it was read, to one this playback leaves alone.
		const kept = WatchlistStatusSchema.options.filter(
			(status) => afterPlayback(status, outcome) === status,
		);

		if (next !== current?.status) {
			await watchlist.set(userId, seriesId, next, kept);
		}
	},

	async followRelease(
		anilistId: number,
		carried: {
			before: readonly number[];
			now: readonly number[];
			/** How many episodes AniList counts. */
			total: number | null;
		},
	) {
		// AniKoto also files a sequel's episodes after the series' own, and lists some twice.
		const isOwn = (number: number) =>
			Number.isInteger(number) && number > 0 && number <= (carried.total ?? Infinity);

		const earlier = [...new Set(carried.before.filter((number) => isOwn(number)))];

		const added = [
			...new Set(carried.now.filter((number) => isOwn(number) && !earlier.includes(number))),
		];

		if (earlier.length === 0 || added.length === 0) {
			return;
		}

		const finished = and(
			eq(episodeProgress.userId, seriesState.userId),
			eq(episodeProgress.seriesId, seriesState.seriesId),
			eq(episodeProgress.finished, true),
			eq(episodeProgress.rewatch, false),
		);

		await db
			.update(seriesState)
			.set({
				status: "watching",
				statusChangedAt: sql`now()`,
			})
			.where(
				and(
					inArray(
						seriesState.seriesId,
						db
							.select({
								id: series.id,
							})
							.from(series)
							.where(and(eq(series.anilistId, anilistId), eq(series.status, "FINISHED"))),
					),
					eq(seriesState.status, "completed"),
					// Someone who completed it with episodes skipped was not waiting for more.
					eq(
						db.$count(episodeProgress, and(finished, inArray(episodeProgress.episode, earlier))),
						earlier.length,
					),
					lt(
						db.$count(episodeProgress, and(finished, inArray(episodeProgress.episode, added))),
						added.length,
					),
				),
			);
	},

	async followUnwatching(userId: string, seriesId: string) {
		const episodes = await titles.episodes(seriesId);

		const played = and(
			eq(episodeProgress.userId, seriesState.userId),
			eq(episodeProgress.seriesId, seriesState.seriesId),
			inArray(
				episodeProgress.episode,
				episodes.map(({ number }) => number),
			),
		);

		const ofSeries = and(
			eq(seriesState.userId, userId),
			eq(seriesState.seriesId, seriesId),
			// Starting a rewatch says the series was watched, whatever is marked in it.
			isNull(seriesState.rewatchStartedAt),
		);

		await db
			.update(seriesState)
			.set({
				status: "plan_to_watch",
				statusChangedAt: sql`now()`,
			})
			.where(
				and(
					ofSeries,
					inArray(seriesState.status, ["completed", "watching"]),
					eq(db.$count(episodeProgress, played), 0),
				),
			);

		// What is left of a completed series here is an episode played partway.
		await db
			.update(seriesState)
			.set({
				status: "watching",
				statusChangedAt: sql`now()`,
			})
			.where(
				and(
					ofSeries,
					eq(seriesState.status, "completed"),
					eq(db.$count(episodeProgress, and(played, eq(episodeProgress.finished, true))), 0),
				),
			);
	},

	async list(userId: string): Promise<WatchlistEntry[]> {
		const rows = await db
			.select({
				addedAt: seriesState.addedAt,
				series,
				status: seriesState.status,
				statusChangedAt: seriesState.statusChangedAt,
			})
			.from(seriesState)
			.innerJoin(series, eq(series.id, seriesState.seriesId))
			.where(and(eq(seriesState.userId, userId), isNotNull(seriesState.status)))
			.orderBy(desc(seriesState.statusChangedAt));

		const entries = rows.map((row) => row.series);

		const cards = await toCards(
			entries,
			entries.map((title) => title.id),
		);

		return rows.flatMap((row) => {
			const card = cards.get(row.series.id);

			const { addedAt, status, statusChangedAt } = row;
			const isListed = card && status && addedAt && statusChangedAt;

			if (!isListed) {
				return [];
			}

			return [
				{
					added_at: addedAt.toISOString(),
					series: card,
					status,
					updated_at: statusChangedAt.toISOString(),
				},
			];
		});
	},

	async remove(userId: string, seriesId: string) {
		await clearSeries(userId, seriesId, {
			watchlist: true,
		});
	},

	async set(
		userId: string,
		seriesId: string,
		status: WatchlistStatus,
		kept: readonly WatchlistStatus[] = [],
	) {
		await titles.assertExists(seriesId);
		await db
			.insert(seriesState)
			.values({
				addedAt: sql`now()`,
				seriesId,
				status,
				statusChangedAt: sql`now()`,
				userId,
			})
			.onConflictDoUpdate({
				set: {
					addedAt: sql`coalesce(${seriesState.addedAt}, now())`,
					status,
					statusChangedAt: sql`now()`,
				},
				setWhere: or(isNull(seriesState.status), notInArray(seriesState.status, [status, ...kept])),
				target: [seriesState.userId, seriesState.seriesId],
			});
	},

	async statuses(userId: string): Promise<WatchlistStatusEntry[]> {
		const rows = await db
			.select({
				seriesId: seriesState.seriesId,
				status: seriesState.status,
			})
			.from(seriesState)
			.where(and(eq(seriesState.userId, userId), isNotNull(seriesState.status)));

		return rows.flatMap((row) => {
			if (row.status) {
				return [
					{
						series_id: row.seriesId,
						status: row.status,
					},
				];
			}

			return [];
		});
	},
};
