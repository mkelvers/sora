import { mock, spyOn } from "bun:test";

import { eq, sql } from "drizzle-orm";
import { Logger } from "graphile-worker";

import { addProfiles } from "../../../test/fixtures";
import * as animeQueries from "../../catalog/queries/anime";
import { catalog } from "../../catalog/queries/anime";
import { db } from "../../database/client";
import { anime } from "../../database/schema/catalog";
import { providerEpisodes, providerMapping } from "../../database/schema/playback";
import { series, titleEpisode } from "../../database/schema/series";
import { progress } from "../../library/progress/progress";
import { watchlist } from "../../library/watchlist/watchlist";
import * as providerUnits from "../../playback/episodes/episodes";
import { store } from "../../series/store";
import { track } from "./airing";
import { storeEntry } from "./series";

/** A series that is airing, and one user following it. */
export class Airing {
	readonly id = `finished-airing-${crypto.randomUUID()}`;
	readonly anilistId = 1_900_000_000 + Math.floor(Math.random() * 100_000_000);
	#total = 2;

	/** Stores the series with the episodes AniKoto carries of it, out of the `total` AniList counts. */
	async add(carried: readonly number[], total = 2) {
		this.#total = total;
		await addProfiles(this.id);
		await db.insert(anime).values({
			anilistId: this.anilistId,
			media: {
				averageScore: null,
				bannerImage: null,
				countryOfOrigin: null,
				coverImage: null,
				description: null,
				duration: null,
				endDate: null,
				episodes: total,
				format: "TV",
				genres: [],
				id: this.anilistId,
				idMal: null,
				isAdult: false,
				nextAiringEpisode: null,
				popularity: null,
				recommendations: null,
				relations: null,
				season: null,
				seasonYear: null,
				source: null,
				staff: null,
				startDate: null,
				status: "FINISHED",
				studios: null,
				synonyms: [],
				tags: [],
				title: {
					english: "Airing",
					native: null,
					romaji: null,
				},
			},
			refreshedAt: new Date(),
		});
		await db.insert(series).values({
			anilistId: this.anilistId,
			id: this.id,
			key: `anilist:${this.anilistId}`,
			kind: "standalone",
			laidOutAt: new Date(0),
			status: "RELEASING",
			title: "Airing",
		});
		await db.insert(titleEpisode).values(
			carried.map((number) => ({
				number,
				seriesId: this.id,
			})),
		);
		await db.insert(providerEpisodes).values({
			anilistId: this.anilistId,
			fetchedAt: new Date(),
			provider: "anikoto",
			units: Airing.#units(carried),
		});
		await db.insert(providerMapping).values({
			anilistId: this.anilistId,
			provider: "anikoto",
			providerMediaId: this.id,
			resolvedAt: new Date(),
		});
	}

	static #units(carried: readonly number[]) {
		return carried.map((number) => ({
			addedAt: null,
			id: `anikoto:${number}`,
			isFiller: false,
			languages: ["sub" as const],
			number,
			title: `Episode ${number}`,
		}));
	}

	/** Stores what AniKoto now carries. */
	async carry(carried: readonly number[]) {
		await db
			.update(providerEpisodes)
			.set({
				units: Airing.#units(carried),
			})
			.where(eq(providerEpisodes.anilistId, this.anilistId));
	}

	/** Stores the status AniList now gives. */
	async turn(status: "CANCELLED" | "FINISHED" | "RELEASING") {
		await db
			.update(anime)
			.set({
				media: sql`jsonb_set(${anime.media}, '{status}', to_jsonb(${status}::text))`,
			})
			.where(eq(anime.anilistId, this.anilistId));
	}

	async finish(episode: number) {
		await progress.save(
			this.id,
			{
				episode,
				seriesId: this.id,
			},
			{
				duration_seconds: 1400,
				finished: true,
				position_seconds: 1400,
			},
		);
	}

	/** Lays the series out again, as the scheduler does once AniList says it has finished. */
	async end() {
		const save = spyOn(store, "save").mockImplementation(async () => {
			await db.update(series).set({ status: "FINISHED" }).where(eq(series.id, this.id));

			return this.id;
		});

		await storeEntry(
			{ anilistId: this.anilistId },
			{
				job: { updated_at: new Date() },
				logger: new Logger(() => mock()),
			},
		);
		save.mockRestore();
	}

	/** Checks on the ended series, once AniKoto carries these episodes and has been looked at `looks` times before. */
	async check(carried: readonly number[], looks: number) {
		const refresh = spyOn(catalog, "refresh").mockImplementation((id) => catalog.anime(id));
		const airings = spyOn(animeQueries, "fetchLatestAiring").mockResolvedValue(null);

		const units = spyOn(providerUnits, "refreshProviderUnits").mockImplementation(async () => {
			await this.carry(carried);

			return Airing.#units(carried);
		});

		await track(
			{
				anilistId: this.anilistId,
				attempt: looks - 1,
				awaitedEpisode: this.#total,
			},
			{
				logger: new Logger(() => mock()),
			},
		);
		refresh.mockRestore();
		airings.mockRestore();
		units.mockRestore();
	}

	async status() {
		const [entry] = await watchlist.statuses(this.id);

		return entry?.status ?? null;
	}
}
