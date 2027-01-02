import { and, asc, eq } from "drizzle-orm";

import { catalog } from "../../catalog/queries/anime";
import { db } from "../../database/client";
import { animeSearch } from "../../database/schema/catalog";
import { episodeProgress } from "../../database/schema/library";
import { providerMapping } from "../../database/schema/playback";
import { titleRelation } from "../../database/schema/series";
import { refreshProviderUnits } from "../../playback/episodes/episodes";
import { list } from "../../playback/episodes/parts.fixture";
import { aniKoto } from "../../playback/providers/registry";
import { Airing } from "./airing.fixture";

export class TwoParts {
	readonly season = new Airing();
	readonly next = new Airing();

	get userId() {
		return this.season.id;
	}

	async add() {
		const { next, season } = this;
		await season.add([1, 2, 3, 4]);
		await next.add([1, 2]);

		await db.insert(animeSearch).values(
			[season, next].map((title) => ({
				anilistId: title.anilistId,
				episodes: 2,
				genres: [],
				isAdult: false,
				popularity: 0,
				searchText: title.id,
				synonyms: [],
				trending: 0,
				updatedAt: new Date(),
			})),
		);

		await db.insert(titleRelation).values({
			anilistId: next.anilistId,
			position: 0,
			relation: "SEQUEL",
			seriesId: season.id,
		});

		await db
			.update(providerMapping)
			.set({
				episodeOffset: 2,
				providerMediaId: season.id,
			})
			.where(eq(providerMapping.anilistId, next.anilistId));

		await season.list(list("shared", 4));
		await next.list(list("shared", 2, { video: 3 }));
	}

	async refresh(count: number) {
		const anime = await catalog.anime(this.season.anilistId);

		return await refreshProviderUnits(
			anime,
			{
				findMedia: () => Promise.resolve(null),
				id: aniKoto.id,
				listEpisodes: () => Promise.resolve(list("shared", count)),
				listsLanguages: false,
				locale: aniKoto.locale,
				resolveStream: () => Promise.reject(new Error("Nothing is played")),
			},
			{
				retryUnmatched: false,
			},
		);
	}

	async watch(title: Airing, episode: number, finished: boolean, rewatch = false) {
		let positionSeconds = 300;

		if (finished) {
			positionSeconds = 1400;
		}

		await db.insert(episodeProgress).values({
			durationSeconds: 1400,
			episode,
			finished,
			positionSeconds,
			rewatch,
			seriesId: title.id,
			userId: this.userId,
			watchedAt: new Date(Date.UTC(2026, 11, episode)),
		});
	}

	async watched(title: Airing) {
		return await db
			.select({
				episode: episodeProgress.episode,
				finished: episodeProgress.finished,
				rewatch: episodeProgress.rewatch,
			})
			.from(episodeProgress)
			.where(and(eq(episodeProgress.seriesId, title.id), eq(episodeProgress.userId, this.userId)))
			.orderBy(asc(episodeProgress.episode));
	}
}
