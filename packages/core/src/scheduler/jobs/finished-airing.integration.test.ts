import { expect, mock, spyOn, test } from "bun:test";

import { defined } from "@sora/shared";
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
import { maximumReleaseAttempts } from "./airing-plan";
import { storeEntry } from "./series";

/** A series that is airing, and one user following it. */
class Airing {
	readonly id = `finished-airing-${crypto.randomUUID()}`;
	readonly anilistId = 1_900_000_000 + Math.floor(Math.random() * 100_000_000);

	/** Stores the series with the episodes AniKoto carries of it, out of the `total` AniList counts. */
	async add(carried: readonly number[], total = 2) {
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
		const [stored] = await db
			.select({
				episodes: sql<number>`(${anime.media} ->> 'episodes')::int`,
			})
			.from(anime)
			.where(eq(anime.anilistId, this.anilistId));

		const refresh = spyOn(catalog, "refresh").mockImplementation((id) => catalog.anime(id));
		const airings = spyOn(animeQueries, "fetchLatestAiring").mockResolvedValue(null);

		const units = spyOn(providerUnits, "refreshProviderUnits").mockImplementation(async () => {
			await db
				.update(providerEpisodes)
				.set({
					units: Airing.#units(carried),
				})
				.where(eq(providerEpisodes.anilistId, this.anilistId));

			return Airing.#units(carried);
		});

		await track(
			{
				anilistId: this.anilistId,
				attempt: looks - 1,
				awaitedEpisode: defined(stored).episodes,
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

test("completes a series whose finale was finished before AniList said it had ended", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	expect(await airing.status()).toBe("watching");

	await airing.end();

	expect(await airing.status()).toBe("completed");
});

test("keeps a series watching while its finale is not out", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.finish(1);

	await airing.end();

	expect(await airing.status()).toBe("watching");
});

test("keeps a series watching while an episode is not finished", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(2);

	await airing.end();

	expect(await airing.status()).toBe("watching");
});

test("keeps a series watching while the user is watching it again", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	await progress.rewatch(airing.id, airing.id);

	await airing.end();

	expect(await airing.status()).toBe("watching");
});

test("keeps a dropped series dropped", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	await watchlist.set(airing.id, airing.id, "dropped");

	await airing.end();

	expect(await airing.status()).toBe("dropped");
});

test("keeps a finished series the user set back to watching when it is laid out again", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	await airing.end();
	await watchlist.set(airing.id, airing.id, "watching");

	await airing.end();

	expect(await airing.status()).toBe("watching");
});

test("completes a series AniKoto stays short of, once its missing finale is given up on", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.finish(1);
	await airing.end();

	await airing.check([1], maximumReleaseAttempts - 1);
	expect(await airing.status()).toBe("watching");

	await airing.check([1], maximumReleaseAttempts);
	expect(await airing.status()).toBe("completed");
});

test("goes back to watching when a finale that was given up on turns up", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.finish(1);
	await airing.end();
	await airing.check([1], maximumReleaseAttempts);
	expect(await airing.status()).toBe("completed");

	await airing.check([1, 2], maximumReleaseAttempts);

	expect(await airing.status()).toBe("watching");
});

test("keeps a series watching while an episode AniKoto has is not listed yet", async () => {
	const airing = new Airing();
	await airing.add([1], 3);
	await airing.finish(1);
	await airing.end();

	await airing.check([1, 2], maximumReleaseAttempts);

	expect(await airing.status()).toBe("watching");
});

test("keeps a series AniKoto has all of watching when the user set it back", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	await airing.end();
	await watchlist.set(airing.id, airing.id, "watching");

	await airing.check([1, 2], maximumReleaseAttempts);

	expect(await airing.status()).toBe("watching");
});

test("keeps a cancelled series watching", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.finish(1);
	await db
		.update(anime)
		.set({
			media: sql`${anime.media} || '{"status":"CANCELLED"}'::jsonb`,
		})
		.where(eq(anime.anilistId, airing.anilistId));

	await airing.check([1], maximumReleaseAttempts);

	expect(await airing.status()).toBe("watching");
});
