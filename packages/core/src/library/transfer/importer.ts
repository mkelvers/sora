import { sequence } from "@sora/shared";
import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "../../database/client";
import {
	episodeProgress,
	importConnection,
	importRecord,
	list,
	seriesState,
	seriesRating,
} from "../../database/schema/library";
import { titleEpisode } from "../../database/schema/series";
import { ids } from "../../ids";
import type { WatchlistStatus } from "../../models/library";
import type {
	ImportConnection,
	ImportDocument,
	LibraryExport,
	LibraryImportReport,
} from "../../models/transfer";
import { scheduleSeriesStore } from "../../scheduler/queue";
import { releaseTime } from "../../series/episodes";
import { store } from "../../series/store";
import { Batches } from "./batches";
import { fromMal } from "./sources";
import type { ListEntry, MalEntry } from "./sources";

/** What an import adds for one title: its place on the watchlist and the episodes it was watched through. */
export interface Addition {
	anilistId: number;
	title: string | null;
	rating?: {
		value: number;
		at: Date;
	};
	status: WatchlistStatus | null;
	addedAt: Date;
	/** When the status last changed; the day it was added if the source has no later date. */
	changedAt: Date;
	/** Episodes from the first to watch through; `null` for every episode released. */
	through: number | null | undefined;
	/** Episodes exactly as a file recorded them. */
	played: LibraryExport["titles"][number]["episodes"];
	/** The names of the lists it is in. */
	lists: string[];
	/** When the rewatch it is in the middle of began; `null` without one. */
	rewatchStartedAt: Date | null;
}

export class Importer {
	/** The titles listed in a report, and the most a single import asks the scheduler to add. */
	static readonly #reported = 50;

	readonly #userId: string;
	readonly #now: Date;

	constructor(userId: string, now: Date) {
		this.#userId = userId;
		this.#now = now;
	}

	static file(file: ImportDocument) {
		if (file.version !== 3) {
			return {
				additions: Importer.#legacy(file),
				lists: [],
			};
		}

		const additions = file.titles.map((title) => {
			const addedAt = new Date(title.added_at ?? file.exported_at);

			const addition: Addition = {
				addedAt,
				anilistId: title.anilist_id,
				changedAt: new Date(title.status_changed_at ?? addedAt),
				lists: title.lists,
				played: title.episodes,
				rewatchStartedAt: null,
				status: title.status,
				through: undefined,
				title: title.title,
			};

			if (title.rewatch_started_at) {
				addition.rewatchStartedAt = new Date(title.rewatch_started_at);
			}

			if (title.my_rating_out_of_5) {
				addition.rating = {
					at: new Date(title.rated_at ?? file.exported_at),
					value: title.my_rating_out_of_5,
				};
			}

			return addition;
		});

		return {
			additions,
			lists: [...file.lists, ...file.titles.flatMap((title) => title.lists)],
		};
	}

	static #legacy(file: Exclude<ImportDocument, LibraryExport>): Addition[] {
		const additions = new Map<number, Addition>();

		const of = (anilistId: number, title: string | null) => {
			const known = additions.get(anilistId);

			if (known) {
				return known;
			}

			const added: Addition = {
				addedAt: new Date(),
				anilistId,
				changedAt: new Date(),
				lists: [],
				played: [],
				rewatchStartedAt: null,
				status: null,
				through: undefined,
				title,
			};

			additions.set(anilistId, added);

			return added;
		};

		for (const entry of file.watchlist) {
			const addition = of(entry.anilist_id, entry.title);
			addition.status = entry.status;
			addition.addedAt = new Date(entry.added_at);
			addition.changedAt = new Date(entry.changed_at ?? entry.added_at);
		}

		for (const row of file.history) {
			const addition = of(row.anilist_id, null);
			addition.played.push({
				episode: row.episode,
				finished: row.finished,
				last_watched_at: row.watched_at,
				length_seconds: row.duration_seconds,
				rewatch: row.rewatch,
				stopped_at_seconds: row.position_seconds,
			});

			if (row.rewatch) {
				// These files never said when a rewatch began; its first episode is the closest they have.
				const watchedAt = new Date(row.watched_at);
				const startedAt = addition.rewatchStartedAt ?? watchedAt;
				addition.rewatchStartedAt = new Date(Math.min(startedAt.getTime(), watchedAt.getTime()));
			}
		}

		if (file.version === 2) {
			const names = new Map(file.titles.map((title) => [title.anilist_id, title.title]));

			for (const row of file.ratings) {
				of(row.anilist_id, names.get(row.anilist_id) ?? null).rating = {
					at: new Date(row.rated_at),
					value: row.rating,
				};
			}
		}

		return [...additions.values()];
	}

	async add(
		additions: readonly Addition[],
		lists: readonly string[] = [],
	): Promise<LibraryImportReport> {
		const userId = this.#userId;
		const now = this.#now;

		const stored = await store.ids(additions.map((addition) => addition.anilistId));
		const missing = additions.filter((addition) => !stored.has(addition.anilistId));

		const present = additions.flatMap((addition) => {
			const seriesId = stored.get(addition.anilistId);

			if (seriesId === undefined) {
				return [];
			}

			return [
				{
					...addition,
					seriesId,
				},
			];
		});

		const addedSeriesIds: string[] = [];
		const addedEpisodes: [string, number, boolean][] = [];

		const addedRatings: {
			series_id: string;
			rating: number;
			rated_at: string;
		}[] = [];

		const addedRewatches: string[] = [];
		const addedLists: string[] = [];
		const addedListTitles: [string, string][] = [];

		let importId: string | null = null;
		await db.transaction(async (tx) => {
			const listed = present.flatMap((addition) => {
				if (addition.status) {
					return [
						{
							addedAt: addition.addedAt,
							seriesId: addition.seriesId,
							status: addition.status,
							statusChangedAt: addition.changedAt,
							userId,
						},
					];
				}

				return [];
			});

			await sequence.all(new Batches(listed).all, async (batch) => {
				const written = await tx
					.insert(seriesState)
					.values(batch)
					.onConflictDoUpdate({
						set: {
							addedAt: sql`excluded.added_at`,
							status: sql`excluded.status`,
							statusChangedAt: sql`excluded.status_changed_at`,
						},
						setWhere: isNull(seriesState.status),
						target: [seriesState.userId, seriesState.seriesId],
					})
					.returning({
						seriesId: seriesState.seriesId,
					});

				addedSeriesIds.push(...written.map((row) => row.seriesId));
			});

			const played = await tx
				.selectDistinct({
					seriesId: episodeProgress.seriesId,
				})
				.from(episodeProgress)
				.where(eq(episodeProgress.userId, userId));

			const playedIds = new Set(played.map((row) => row.seriesId));

			// A rewatch hides the first viewing's progress, so one is never put over the profile's own.
			const rewatches = present.filter(
				(addition) => addition.rewatchStartedAt && !playedIds.has(addition.seriesId),
			);

			await sequence.all(new Batches(rewatches).all, async (batch) => {
				const written = await tx
					.insert(seriesState)
					.values(
						batch.map((addition) => ({
							rewatchStartedAt: addition.rewatchStartedAt,
							seriesId: addition.seriesId,
							userId,
						})),
					)
					.onConflictDoUpdate({
						set: {
							rewatchStartedAt: sql`excluded.rewatch_started_at`,
						},
						setWhere: isNull(seriesState.rewatchStartedAt),
						target: [seriesState.userId, seriesState.seriesId],
					})
					.returning({
						seriesId: seriesState.seriesId,
					});

				addedRewatches.push(...written.map((row) => row.seriesId));
			});

			const rewatching = new Set(addedRewatches);

			const recorded = present.flatMap((addition) =>
				addition.played
					.filter((row) => !row.rewatch || rewatching.has(addition.seriesId))
					.map((row) => ({
						durationSeconds: row.length_seconds,
						episode: row.episode,
						finished: row.finished,
						positionSeconds: row.stopped_at_seconds,
						rewatch: row.rewatch,
						seriesId: addition.seriesId,
						userId,
						watchedAt: new Date(row.last_watched_at),
					})),
			);

			const through = present.filter((addition) => addition.through !== undefined);

			let released: {
				number: number;
				runtimeMinutes: number | null;
				seriesId: string;
			}[] = [];

			if (through.length) {
				released = await tx
					.select({
						number: titleEpisode.number,
						runtimeMinutes: titleEpisode.runtimeMinutes,
						seriesId: titleEpisode.seriesId,
					})
					.from(titleEpisode)
					.where(
						and(
							inArray(
								titleEpisode.seriesId,
								through.map((addition) => addition.seriesId),
							),
							or(
								and(isNull(titleEpisode.airedAt), isNull(titleEpisode.airDate)),
								lte(releaseTime, now),
							),
						),
					);
			}

			const limits = new Map(through.map((addition) => [addition.seriesId, addition.through]));

			const watched = released.flatMap((episode) => {
				const limit = limits.get(episode.seriesId);

				const pastLimit = limit !== null && limit !== undefined && episode.number > limit;

				if (pastLimit) {
					return [];
				}

				const durationSeconds = (episode.runtimeMinutes ?? 0) * 60;

				return [
					{
						durationSeconds,
						episode: episode.number,
						finished: true,
						positionSeconds: durationSeconds,
						rewatch: false,
						seriesId: episode.seriesId,
						userId,
						watchedAt: now,
					},
				];
			});

			await sequence.all(new Batches([...recorded, ...watched]).all, async (batch) => {
				const written = await tx
					.insert(episodeProgress)
					.values(batch)
					.onConflictDoNothing()
					.returning({
						episode: episodeProgress.episode,
						rewatch: episodeProgress.rewatch,
						seriesId: episodeProgress.seriesId,
					});

				addedEpisodes.push(
					...written.map((row): [string, number, boolean] => [
						row.seriesId,
						row.episode,
						row.rewatch,
					]),
				);
			});

			const rated = present.flatMap((addition) => {
				if (!addition.rating) {
					return [];
				}

				return [
					{
						ratedAt: this.#notAfter(addition.rating.at),
						rating: addition.rating.value,
						seriesId: addition.seriesId,
						userId,
					},
				];
			});

			await sequence.all(new Batches(rated).all, async (batch) => {
				const written = await tx
					.insert(seriesRating)
					.values(batch)
					.onConflictDoNothing()
					.returning({
						ratedAt: seriesRating.ratedAt,
						rating: seriesRating.rating,
						seriesId: seriesRating.seriesId,
					});

				addedRatings.push(
					...written.map((row) => ({
						rated_at: row.ratedAt.toISOString(),
						rating: row.rating,
						series_id: row.seriesId,
					})),
				);
			});

			const named = lists.map((name, index) => ({
				// Lists are shown oldest first, so the file's order has to be in their dates.
				createdAt: new Date(now.getTime() + index),
				id: ids.create(),
				name,
				userId,
			}));

			await sequence.all(new Batches(named).all, async (batch) => {
				const written = await tx.insert(list).values(batch).onConflictDoNothing().returning({
					id: list.id,
				});

				addedLists.push(...written.map((row) => row.id));
			});

			const memberships = present.flatMap((addition) =>
				addition.lists.map((name) => ({
					n: name,
					s: addition.seriesId,
				})),
			);

			await sequence.all(new Batches(memberships).all, async (batch) => {
				const rows = JSON.stringify(batch);

				const written = await tx.execute(sql`
					insert into list_title (list_id, series_id)
					select list.id, added.s
					from jsonb_to_recordset(${rows}::text::jsonb) as added(n text, s text)
					join list on list.user_id = ${userId} and lower(list.name) = lower(added.n)
					on conflict do nothing
					returning list_id, series_id
				`);

				addedListTitles.push(
					...z
						.array(
							z.object({
								list_id: z.string(),
								series_id: z.string(),
							}),
						)
						.parse([...written])
						.map((row): [string, string] => [row.list_id, row.series_id]),
				);
			});

			await tx.delete(importRecord).where(eq(importRecord.userId, userId));

			const hasAdditions = [
				addedSeriesIds,
				addedEpisodes,
				addedRatings,
				addedRewatches,
				addedLists,
				addedListTitles,
			].some((added) => added.length > 0);

			if (hasAdditions) {
				importId = crypto.randomUUID();
				await tx.insert(importRecord).values({
					episodes: addedEpisodes,
					id: importId,
					lists: {
						created: addedLists,
						titles: addedListTitles,
					},
					ratings: addedRatings,
					rewatches: addedRewatches,
					seriesIds: addedSeriesIds,
					userId,
				});
			}
		});

		await Promise.all(
			missing.slice(0, 100).map((addition) => scheduleSeriesStore(addition.anilistId, "backfill")),
		);

		return {
			episodes_added: addedEpisodes.length,
			import_id: importId,
			list_titles_added: addedListTitles.length,
			lists_added: addedLists.length,
			not_in_sora: missing.slice(0, Importer.#reported).map((addition) => ({
				anilist_id: addition.anilistId,
				title: addition.title,
			})),
			not_in_sora_count: missing.length,
			ratings_added: addedRatings.length,
			watchlist_added: addedSeriesIds.length,
			watchlist_kept: present.filter((addition) => addition.status).length - addedSeriesIds.length,
		};
	}

	async addMal(entries: readonly MalEntry[]): Promise<LibraryImportReport> {
		const { matched, unmatched } = await fromMal(entries);
		const report = await this.add(this.from(matched));

		return {
			...report,
			not_in_sora: [
				...report.not_in_sora,
				...unmatched.map((entry) => ({
					anilist_id: null,
					title: entry.title,
				})),
			].slice(0, Importer.#reported),
			not_in_sora_count: report.not_in_sora_count + unmatched.length,
		};
	}

	async remember(source: ImportConnection["source"], accountName: string) {
		const userId = this.#userId;

		await db
			.insert(importConnection)
			.values({
				accountName,
				source,
				userId,
			})
			.onConflictDoUpdate({
				set: {
					accountName,
					connectedAt: new Date(),
				},
				target: [importConnection.userId, importConnection.source],
			});
	}

	from(entries: readonly ListEntry[]): Addition[] {
		return entries.map((entry) => ({
			addedAt: this.#notAfter(entry.addedAt),
			anilistId: entry.anilistId,
			changedAt: this.#notAfter(entry.changedAt ?? entry.addedAt),
			lists: [],
			played: [],
			rewatchStartedAt: null,
			status: entry.status,
			through: entry.through,
			title: entry.title,
		}));
	}

	#notAfter(date: Date | null) {
		const now = this.#now;

		// A wrong clock on the other site must not put a title ahead of everything done next.
		if (date && date < now) {
			return date;
		}

		return now;
	}
}
