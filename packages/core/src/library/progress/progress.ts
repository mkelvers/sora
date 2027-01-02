import { defined, sequence } from "@sora/shared";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { seriesAllowed } from "../../catalog/visibility";
import { db } from "../../database/client";
import { episodeProgress, seriesState } from "../../database/schema/library";
import { series } from "../../database/schema/series";
import { InvalidInputError } from "../../errors";
import { ProgressInputSchema } from "../../models/library";
import type {
	ContinueWatching,
	NextEpisode,
	Progress,
	ProgressInput,
	SeriesProgress,
} from "../../models/library";
import type { MovedEpisode } from "../../playback/episodes/parts";
import { locate } from "../../series/episodes";
import { listedDatesOf, toCards, titles } from "../../series/queries";
import { clearSeries } from "../state";
import { watchlist } from "../watchlist/watchlist";
import { Played } from "./played";
import { Viewer } from "./viewer";

/** An episode, by its series and its number in it. */
export interface EpisodeAddress {
	seriesId: string;
	/** The episode's number in the series, from 1. */
	episode: number;
}

const uniqueKey = [
	episodeProgress.userId,
	episodeProgress.seriesId,
	episodeProgress.episode,
	episodeProgress.rewatch,
];

export const progress = {
	async continueWatching(userId: string): Promise<ContinueWatching[]> {
		const viewer = new Viewer(userId);

		/** The series {@link progress.continueWatching} looks at, the most recently played. */
		const recentSeries = 30;

		const latest = db
			.selectDistinctOn([episodeProgress.seriesId], {
				dismissedAt: seriesState.dismissedAt,
				episode: episodeProgress.episode,
				finished: episodeProgress.finished,
				rewatch: episodeProgress.rewatch,
				seriesId: episodeProgress.seriesId,
				watchedAt: episodeProgress.watchedAt,
			})
			.from(episodeProgress)
			.leftJoin(
				seriesState,
				and(
					eq(seriesState.userId, episodeProgress.userId),
					eq(seriesState.seriesId, episodeProgress.seriesId),
				),
			)
			.where(
				and(
					eq(episodeProgress.userId, userId),
					eq(episodeProgress.rewatch, sql`(${seriesState.rewatchStartedAt} is not null)`),
				),
			)
			.orderBy(
				episodeProgress.seriesId,
				desc(episodeProgress.watchedAt),
				desc(episodeProgress.episode),
			)
			.as("latest");

		const played = await db
			.select({
				episode: latest.episode,
				finished: latest.finished,
				rewatch: latest.rewatch,
				seriesId: latest.seriesId,
			})
			.from(latest)
			.innerJoin(series, eq(series.id, latest.seriesId))
			.where(
				and(
					seriesAllowed,
					or(isNull(latest.dismissedAt), lt(latest.dismissedAt, latest.watchedAt)),
				),
			)
			.orderBy(desc(latest.watchedAt))
			.limit(recentSeries);

		const next = await viewer.next(played);

		if (next.size === 0) {
			return [];
		}

		const rows = await db
			.select()
			.from(series)
			.where(inArray(series.id, [...next.keys()]));

		const [cards, listed, finishedRows] = await Promise.all([
			toCards(rows),
			listedDatesOf(rows),
			db
				.select({
					episode: episodeProgress.episode,
					seriesId: episodeProgress.seriesId,
				})
				.from(episodeProgress)
				.where(
					and(
						eq(episodeProgress.userId, userId),
						eq(episodeProgress.finished, true),
						eq(episodeProgress.rewatch, false),
						inArray(episodeProgress.seriesId, [...next.keys()]),
					),
				),
		]);

		const finished = Map.groupBy(finishedRows, (row) => row.seriesId);

		return played.flatMap(({ seriesId, rewatch }) => {
			const card = cards.get(seriesId);
			const episode = next.get(seriesId);
			const done = new Set(finished.get(seriesId)?.map((row) => row.episode));

			const complete =
				!rewatch && (listed.get(seriesId) ?? []).every(({ number }) => done.has(number));

			const isShown = card && episode && !complete;

			if (!isShown) {
				return [];
			}

			return [
				{
					series: card,
					...episode,
				},
			];
		});
	},

	async dismiss(userId: string, seriesId: string) {
		await titles.assertExists(seriesId);
		await db
			.insert(seriesState)
			.values({
				dismissedAt: sql`now()`,
				seriesId,
				userId,
			})
			.onConflictDoUpdate({
				set: {
					dismissedAt: sql`now()`,
				},
				target: [seriesState.userId, seriesState.seriesId],
			});
	},

	async get(userId: string, address: EpisodeAddress): Promise<Progress | null> {
		const viewer = new Viewer(userId);

		const [row] = await db
			.select()
			.from(episodeProgress)
			.where(
				and(
					eq(episodeProgress.userId, userId),
					eq(episodeProgress.seriesId, address.seriesId),
					eq(episodeProgress.episode, address.episode),
					eq(episodeProgress.rewatch, await viewer.rewatching(address.seriesId)),
				),
			)
			.limit(1);

		if (row) {
			return new Played(row).progress;
		}

		return null;
	},

	async markUnwatched(userId: string, address: EpisodeAddress) {
		const viewer = new Viewer(userId);

		await locate(address.seriesId, address.episode);
		await db
			.delete(episodeProgress)
			.where(
				and(
					eq(episodeProgress.userId, userId),
					eq(episodeProgress.seriesId, address.seriesId),
					eq(episodeProgress.episode, address.episode),
					eq(episodeProgress.rewatch, await viewer.rewatching(address.seriesId)),
				),
			);
		await watchlist.followUnwatching(userId, address.seriesId);
	},

	async markWatched(userId: string, seriesId: string, episode?: number) {
		const viewer = new Viewer(userId);

		const listed = await titles.episodes(seriesId);

		if (episode !== undefined) {
			await locate(seriesId, episode);
		}

		const marked = listed.filter(
			(candidate) => episode === undefined || candidate.number === episode,
		);

		const last = marked.at(-1);

		if (!last) {
			return;
		}

		const rewatching = await viewer.rewatching(seriesId);
		const ending = rewatching && episode === undefined;
		const rewatch = rewatching && !ending;

		const playedRows = await db
			.select({
				durationSeconds: episodeProgress.durationSeconds,
				episode: episodeProgress.episode,
			})
			.from(episodeProgress)
			.where(
				and(
					eq(episodeProgress.userId, userId),
					eq(episodeProgress.seriesId, seriesId),
					eq(episodeProgress.rewatch, rewatch),
				),
			);

		const played = new Map(playedRows.map((row) => [row.episode, row.durationSeconds]));
		await db
			.insert(episodeProgress)
			.values(
				marked.map((candidate) => {
					const durationSeconds =
						played.get(candidate.number) ?? (candidate.runtime_minutes ?? 0) * 60;

					return {
						durationSeconds,
						episode: candidate.number,
						finished: true,
						positionSeconds: durationSeconds,
						rewatch,
						seriesId,
						userId,
					};
				}),
			)
			.onConflictDoUpdate({
				set: {
					durationSeconds: sql`excluded.duration_seconds`,
					finished: true,
					positionSeconds: sql`excluded.duration_seconds`,
					watchedAt: sql`now()`,
				},
				target: uniqueKey,
				...(ending && {
					setWhere: eq(episodeProgress.finished, false),
				}),
			});

		if (ending) {
			await viewer.endRewatch(seriesId);
		}

		await viewer.after({
			episode: last.number,
			finished: true,
			rewatch,
			seriesId,
		});
	},

	async move(seriesId: string, episodes: readonly MovedEpisode[]) {
		const destinations = new Map(episodes.map((episode) => [episode.from, episode]));
		// Recaps are numbered between two episodes, which progress never is.
		const numbers = [...destinations.keys()].filter((number) => Number.isInteger(number));

		const moved = await db.transaction(async (tx) => {
			const taken = await tx
				.delete(episodeProgress)
				.where(
					and(eq(episodeProgress.seriesId, seriesId), inArray(episodeProgress.episode, numbers)),
				)
				.returning();

			const rows = taken.map((row) => {
				const { part, to } = defined(destinations.get(row.episode));

				return {
					...row,
					episode: to,
					// The part is not being watched again, even when the season is.
					rewatch: false,
					seriesId: part.seriesId,
				};
			});

			await sequence.all(rows, async (row) => {
				await tx
					.insert(episodeProgress)
					.values(row)
					.onConflictDoUpdate({
						set: {
							durationSeconds: row.durationSeconds,
							finished: row.finished,
							positionSeconds: row.positionSeconds,
							watchedAt: row.watchedAt,
						},
						setWhere: sql`not ${episodeProgress.finished} and (excluded.finished or excluded.watched_at > ${episodeProgress.watchedAt})`,
						target: uniqueKey,
					});
			});

			return rows;
		});

		const latest = new Map(
			moved
				.toSorted((left, right) => left.watchedAt.getTime() - right.watchedAt.getTime())
				.map((row) => [`${row.userId}:${row.seriesId}`, row]),
		);

		await sequence.all([...latest.values()], async (row) => {
			await watchlist.followPlayback(row.userId, row.seriesId, {
				episode: row.episode,
				finished: row.finished,
				rewatching: false,
			});
		});
	},

	async remove(userId: string, seriesId: string) {
		await titles.assertExists(seriesId);
		await db
			.delete(episodeProgress)
			.where(and(eq(episodeProgress.userId, userId), eq(episodeProgress.seriesId, seriesId)));
		await clearSeries(userId, seriesId, {
			dismissal: true,
			rewatch: true,
		});
		await watchlist.followUnwatching(userId, seriesId);
	},

	async rewatch(userId: string, seriesId: string) {
		const viewer = new Viewer(userId);

		await titles.assertExists(seriesId);
		await viewer.forgetRewatch(seriesId);
		await db
			.insert(seriesState)
			.values({
				rewatchStartedAt: sql`now()`,
				seriesId,
				userId,
			})
			.onConflictDoUpdate({
				set: {
					rewatchStartedAt: sql`now()`,
				},
				target: [seriesState.userId, seriesState.seriesId],
			});
	},

	async save(
		userId: string,
		address: EpisodeAddress,
		input: ProgressInput,
	): Promise<Progress | null> {
		const viewer = new Viewer(userId);

		const parsed = ProgressInputSchema.safeParse(input);

		if (!parsed.success) {
			throw new InvalidInputError("Invalid progress", {
				cause: parsed.error,
			});
		}

		await locate(address.seriesId, address.episode);

		// Opening an episode and leaving before it plays is not watching it.
		if (parsed.data.position_seconds === 0 && !parsed.data.finished) {
			return progress.get(userId, address);
		}

		const values = {
			durationSeconds: parsed.data.duration_seconds,
			finished: parsed.data.finished,
			positionSeconds: Math.min(parsed.data.position_seconds, parsed.data.duration_seconds),
		};

		let rewatch = await viewer.rewatching(address.seriesId);

		// Playing part of an episode of a series the user already watched is
		// watching it again, as pressing Rewatch would have started.
		const replaying =
			!rewatch && !values.finished && (await viewer.finishedFirstViewing(address.seriesId));

		if (replaying) {
			await progress.rewatch(userId, address.seriesId);
			rewatch = true;
		}

		const [row] = await db
			.insert(episodeProgress)
			.values({
				userId,
				...address,
				...values,
				rewatch,
			})
			.onConflictDoUpdate({
				set: {
					...values,
					watchedAt: sql`now()`,
				},
				setWhere: sql`not ${episodeProgress.finished} or excluded.finished`,
				target: uniqueKey,
			})
			.returning();

		await viewer.after({
			...address,
			finished: values.finished,
			rewatch,
		});

		if (!row) {
			return progress.get(userId, address);
		}

		return new Played(row).progress;
	},

	async series(userId: string, seriesId: string): Promise<SeriesProgress> {
		const viewer = new Viewer(userId);

		await titles.assertExists(seriesId);

		const [state] = await db
			.select({
				rewatchStartedAt: seriesState.rewatchStartedAt,
				status: seriesState.status,
			})
			.from(seriesState)
			.where(and(eq(seriesState.userId, userId), eq(seriesState.seriesId, seriesId)))
			.limit(1);

		const startedAt = state?.rewatchStartedAt ?? null;
		const rewatch = startedAt !== null;

		const rows = await db
			.select()
			.from(episodeProgress)
			.where(
				and(
					eq(episodeProgress.userId, userId),
					eq(episodeProgress.seriesId, seriesId),
					eq(episodeProgress.rewatch, rewatch),
				),
			)
			.orderBy(desc(episodeProgress.watchedAt), desc(episodeProgress.episode));

		const [last] = rows;
		const seriesEpisodes = await titles.episodes(seriesId);
		const listed = new Set(seriesEpisodes.map((candidate) => candidate.number));
		const done = new Set(rows.filter((row) => row.finished).map((row) => row.episode));
		const skipped = seriesEpisodes.find((candidate) => !done.has(candidate.number));
		const finished = !rewatch && done.size > 0 && !skipped;
		let next: NextEpisode | null = null;

		if (rewatch && !last) {
			next = {
				duration_seconds: null,
				episode: 1,
				position_seconds: 0,
			};
		} else if (last && !finished) {
			const upcoming = await viewer.next([last]);
			next = upcoming.get(seriesId) ?? null;
		}

		// Someone who marked the series completed is not coming back for what they skipped.
		const offersSkipped = last && !next && !rewatch && skipped && state?.status !== "completed";

		if (offersSkipped) {
			const resumed = await viewer.next([
				{
					episode: skipped.number,
					finished: false,
					rewatch,
					seriesId,
				},
			]);

			next = resumed.get(seriesId) ?? null;
		}

		return {
			// An import also marks episodes the series does not list.
			episodes: rows
				.filter((row) => listed.has(row.episode))
				.map((row) => new Played(row).progress),
			finished,
			next,
			rewatch_started_at: startedAt?.toISOString() ?? null,
		};
	},
};
