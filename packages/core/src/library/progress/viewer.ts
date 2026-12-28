import { and, eq, or, sql } from "drizzle-orm";

import { db } from "../../database/client";
import { episodeProgress, seriesState } from "../../database/schema/library";
import type { NextEpisode } from "../../models/library";
import { titles } from "../../series/queries";
import { clearSeries } from "../state";
import { watchlist } from "../watchlist/watchlist";
import type { EpisodeAddress } from "./progress";

export class Viewer {
	readonly #userId: string;

	constructor(userId: string) {
		this.#userId = userId;
	}

	async rewatching(seriesId: string): Promise<boolean> {
		const userId = this.#userId;

		const [state] = await db
			.select({
				rewatchStartedAt: seriesState.rewatchStartedAt,
			})
			.from(seriesState)
			.where(and(eq(seriesState.userId, userId), eq(seriesState.seriesId, seriesId)))
			.limit(1);

		return !!state?.rewatchStartedAt;
	}

	async finishedFirstViewing(seriesId: string): Promise<boolean> {
		const userId = this.#userId;

		const [rows, episodes] = await Promise.all([
			db
				.select({
					episode: episodeProgress.episode,
				})
				.from(episodeProgress)
				.where(
					and(
						eq(episodeProgress.userId, userId),
						eq(episodeProgress.seriesId, seriesId),
						eq(episodeProgress.rewatch, false),
						eq(episodeProgress.finished, true),
					),
				),
			titles.episodes(seriesId),
		]);

		const done = new Set(rows.map((row) => row.episode));

		return done.size > 0 && episodes.every(({ number }) => done.has(number));
	}

	async forgetRewatch(seriesId: string) {
		const userId = this.#userId;

		await db.transaction(async (tx) => {
			const forgotten = await tx
				.delete(episodeProgress)
				.where(
					and(
						eq(episodeProgress.userId, userId),
						eq(episodeProgress.seriesId, seriesId),
						eq(episodeProgress.rewatch, true),
					),
				)
				.returning();

			const finished = forgotten.filter((row) => row.finished);

			if (finished.length === 0) {
				return;
			}

			// An episode that came out during the rewatch was first watched in it.
			await tx
				.insert(episodeProgress)
				.values(
					finished.map((row) => ({
						...row,
						rewatch: false,
					})),
				)
				.onConflictDoUpdate({
					set: {
						durationSeconds: sql`excluded.duration_seconds`,
						finished: true,
						positionSeconds: sql`excluded.position_seconds`,
						watchedAt: sql`excluded.watched_at`,
					},
					setWhere: eq(episodeProgress.finished, false),
					target: [
						episodeProgress.userId,
						episodeProgress.seriesId,
						episodeProgress.episode,
						episodeProgress.rewatch,
					],
				});
		});
	}

	async endRewatch(seriesId: string) {
		const userId = this.#userId;

		await this.forgetRewatch(seriesId);
		await clearSeries(userId, seriesId, {
			rewatch: true,
		});
	}

	async after({
		episode,
		finished,
		rewatch,
		seriesId,
	}: EpisodeAddress & {
		finished: boolean;
		/** Whether what was saved belongs to a rewatch, which can start or end meanwhile. */
		rewatch: boolean;
	}) {
		const userId = this.#userId;

		await watchlist.followPlayback(userId, seriesId, {
			episode,
			finished,
			rewatching: rewatch,
		});

		if (finished && rewatch) {
			const adjacent = await titles.adjacentEpisodes(seriesId, episode);

			if (adjacent.next === null) {
				await this.endRewatch(seriesId);
			}
		}
	}

	async next(
		played: readonly (EpisodeAddress & {
			finished: boolean;
			rewatch: boolean;
		})[],
	): Promise<Map<string, NextEpisode>> {
		const userId = this.#userId;

		const candidates = await Promise.all(
			played.map(async (last) => {
				if (!last.finished) {
					return {
						episode: last.episode,
						rewatch: last.rewatch,
						seriesId: last.seriesId,
					};
				}

				const adjacent = await titles.adjacentEpisodes(last.seriesId, last.episode);

				return {
					episode: adjacent.next,
					rewatch: last.rewatch,
					seriesId: last.seriesId,
				};
			}),
		);

		const found = candidates.flatMap(({ seriesId, rewatch, episode }) => {
			if (episode === null) {
				return [];
			}

			return [
				{
					episode,
					rewatch,
					seriesId,
				},
			];
		});

		if (found.length === 0) {
			return new Map();
		}

		const started = await db
			.select()
			.from(episodeProgress)
			.where(
				and(
					eq(episodeProgress.userId, userId),
					eq(episodeProgress.finished, false),
					or(
						...found.map((next) =>
							and(
								eq(episodeProgress.seriesId, next.seriesId),
								eq(episodeProgress.episode, next.episode),
								eq(episodeProgress.rewatch, next.rewatch),
							),
						),
					),
				),
			);

		return new Map(
			found.map(({ seriesId, rewatch, episode }) => {
				const unfinished = started.find(
					(row) => row.seriesId === seriesId && row.episode === episode && row.rewatch === rewatch,
				);

				return [
					seriesId,
					{
						duration_seconds: unfinished?.durationSeconds ?? null,
						episode,
						position_seconds: unfinished?.positionSeconds ?? 0,
					},
				];
			}),
		);
	}
}
