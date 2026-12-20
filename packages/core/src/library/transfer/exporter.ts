import { sequence } from "@sora/shared";
import { and, asc, desc, eq, gte, inArray, isNotNull, or } from "drizzle-orm";

import { db } from "../../database/client";
import { animeSearch, animeSearchTag } from "../../database/schema/catalog";
import {
	episodeProgress,
	list,
	listTitle,
	seriesRating,
	seriesState,
} from "../../database/schema/library";
import { series } from "../../database/schema/series";
import type { LibraryExport } from "../../models/transfer";
import { Batches } from "./batches";
import { summarizeTaste } from "./taste-summary";

export const exportLibrary = async (userId: string, now = new Date()): Promise<LibraryExport> => {
	const played = db
		.select({
			seriesId: episodeProgress.seriesId,
		})
		.from(episodeProgress)
		.where(eq(episodeProgress.userId, userId));

	const inLists = db
		.select({
			seriesId: listTitle.seriesId,
		})
		.from(listTitle)
		.innerJoin(list, eq(list.id, listTitle.listId))
		.where(eq(list.userId, userId));

	const [rows, history, owned, listed] = await Promise.all([
		db
			.select({
				addedAt: seriesState.addedAt,
				basedOn: animeSearch.source,
				english: animeSearch.english,
				episodesTotal: animeSearch.episodes,
				format: animeSearch.format,
				genres: animeSearch.genres,
				minutes: animeSearch.duration,
				native: animeSearch.native,
				ratedAt: seriesRating.ratedAt,
				rating: seriesRating.rating,
				rewatchStartedAt: seriesState.rewatchStartedAt,
				romaji: animeSearch.romaji,
				score: animeSearch.averageScore,
				series,
				status: seriesState.status,
				statusChangedAt: seriesState.statusChangedAt,
				studios: animeSearch.studios,
				year: animeSearch.seasonYear,
			})
			.from(series)
			.leftJoin(animeSearch, eq(animeSearch.anilistId, series.anilistId))
			.leftJoin(
				seriesState,
				and(eq(seriesState.seriesId, series.id), eq(seriesState.userId, userId)),
			)
			.leftJoin(
				seriesRating,
				and(eq(seriesRating.seriesId, series.id), eq(seriesRating.userId, userId)),
			)
			.where(
				or(
					isNotNull(seriesState.status),
					isNotNull(seriesState.rewatchStartedAt),
					isNotNull(seriesRating.rating),
					inArray(series.id, played),
					inArray(series.id, inLists),
				),
			)
			.orderBy(asc(series.title), asc(series.anilistId)),
		db
			.select()
			.from(episodeProgress)
			.where(eq(episodeProgress.userId, userId))
			.orderBy(asc(episodeProgress.rewatch), asc(episodeProgress.episode)),
		db
			.select({
				id: list.id,
				name: list.name,
			})
			.from(list)
			.where(eq(list.userId, userId))
			.orderBy(asc(list.createdAt), asc(list.id)),
		db
			.select({
				listId: listTitle.listId,
				seriesId: listTitle.seriesId,
			})
			.from(listTitle)
			.innerJoin(list, eq(list.id, listTitle.listId))
			.where(eq(list.userId, userId)),
	]);

	const tags: {
		anilistId: number;
		name: string;
	}[] = [];

	await sequence.all(new Batches(rows).all, async (batch) => {
		const found = await db
			.select({
				anilistId: animeSearchTag.anilistId,
				name: animeSearchTag.tag,
			})
			.from(animeSearchTag)
			.where(
				and(
					inArray(
						animeSearchTag.anilistId,
						batch.map((row) => row.series.anilistId),
					),
					eq(animeSearchTag.spoiler, false),
					// The file leaves the rank out, so a tag that barely applies would mislead.
					gte(animeSearchTag.rank, 60),
				),
			)
			.orderBy(desc(animeSearchTag.rank), asc(animeSearchTag.tag));

		tags.push(...found);
	});

	const tagsById = Map.groupBy(tags, (tag) => tag.anilistId);
	const historyById = Map.groupBy(history, (row) => row.seriesId);

	const titles = rows.map((row): LibraryExport["titles"][number] => {
		const { anilistId, id, overview, title } = row.series;
		const episodes = historyById.get(id) ?? [];

		const listIds = new Set(
			listed.filter((member) => member.seriesId === id).map((member) => member.listId),
		);

		return {
			added_at: row.addedAt?.toISOString() ?? null,
			anilist_id: anilistId,
			anilist_score_out_of_100: row.score,
			based_on: row.basedOn,
			english_title: row.english,
			episodes: episodes.map((episode) => ({
				episode: episode.episode,
				finished: episode.finished,
				last_watched_at: episode.watchedAt.toISOString(),
				length_seconds: episode.durationSeconds,
				rewatch: episode.rewatch,
				stopped_at_seconds: episode.positionSeconds,
			})),
			episodes_total: row.episodesTotal,
			episodes_watched: episodes.filter((episode) => episode.finished && !episode.rewatch).length,
			format: row.format,
			genres: row.genres ?? [],
			japanese_title: row.native,
			lists: owned.filter((candidate) => listIds.has(candidate.id)).map(({ name }) => name),
			minutes_per_episode: row.minutes,
			my_rating_out_of_5: row.rating,
			rated_at: row.ratedAt?.toISOString() ?? null,
			rewatch_started_at: row.rewatchStartedAt?.toISOString() ?? null,
			romaji_title: row.romaji,
			status: row.status,
			status_changed_at: row.statusChangedAt?.toISOString() ?? null,
			studios: row.studios ?? [],
			synopsis: overview,
			tags: (tagsById.get(anilistId) ?? []).map((tag) => tag.name),
			title,
			year: row.year,
		};
	});

	return {
		exported_at: now.toISOString(),
		format: "sora-library",
		lists: owned.map((row) => row.name),
		taste_by_genre: summarizeTaste(titles),
		titles,
		version: 3,
	};
};
