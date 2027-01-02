import { beforeEach, expect, test } from "bun:test";

import { asc } from "drizzle-orm";

import { db } from "../../database/client";
import { anime } from "../../database/schema/catalog";
import {
	anikotoSeries,
	episodeDub,
	providerEpisodes,
	providerMapping,
} from "../../database/schema/playback";
import { aniKotoCatalog } from "./anikoto-catalog";
import { media, series } from "./anikoto-catalog.fixture";

/** An anime matched to a provider's series. */
class Match {
	readonly #anilistId: number;
	readonly #provider: string;

	constructor(anilistId: number, provider = "anikoto") {
		this.#anilistId = anilistId;
		this.#provider = provider;
	}

	/** Stores it with the episode list and dubs that came with it. */
	async store(mediaId: number, method: "id" | "title" | "continuation") {
		const anilistId = this.#anilistId;
		const provider = this.#provider;

		await db.insert(providerMapping).values({
			anilistId,
			method,
			provider,
			providerMediaId: String(mediaId),
			resolvedAt: new Date(),
		});
		await db.insert(providerEpisodes).values({
			anilistId,
			fetchedAt: new Date(),
			provider,
			units: [],
		});

		if (provider === "anikoto") {
			await db.insert(episodeDub).values({
				anilistId,
				episode: 1,
			});
		}
	}
}

beforeEach(async () => {
	// Keep the queries on the fixtures, not the development database's catalogue.
	await db.execute(`
		create temporary table anime (like public.anime including all) on commit drop
	`);
	await db.execute(`
		create temporary table anikoto_series (like public.anikoto_series including all) on commit drop
	`);
	await db.execute(`
		create temporary table provider_mapping (like public.provider_mapping including all) on commit drop
	`);
	await db.execute(`
		create temporary table provider_episodes (like public.provider_episodes including all) on commit drop
	`);
	await db.execute(`
		create temporary table episode_dub (like public.episode_dub including all) on commit drop
	`);

	await db.insert(anime).values(
		[
			media({
				format: "ONA",
				id: 102_427,
				idMal: 36_040,
			}),
			media({
				format: "ONA",
				id: 98_629,
				idMal: 34_642,
			}),
		].map((entry) => ({
			anilistId: entry.id,
			media: entry,
			refreshedAt: new Date(),
		})),
	);
	await db.insert(anikotoSeries).values([
		series({
			anikotoId: 1877,
			anilistId: 15_061,
			malId: 15_061,
			title: "Aikatsu!",
		}),
		series({
			anikotoId: 4806,
			anilistId: 102_427,
			malId: 36_040,
			title: "Knights of the Zodiac: Saint Seiya",
		}),
		series({
			anikotoId: 728,
			anilistId: 98_629,
			malId: 21_843,
			title: "Rage of Bahamut: Genesis",
		}),
		series({
			anikotoId: 979,
			title: "Detective Conan Movie 08: Magician of the Silver Sky",
		}),
		series({
			anikotoId: 1585,
			anilistId: 99_147,
			malId: 35_760,
			title: "Attack on Titan Season 3",
		}),
	]);
});

test("dropMisfiled forgets matches to another anime's series, and the parts counted from them", async () => {
	await new Match(15_061).store(1877, "id");
	await new Match(20_181).store(1877, "title");
	await new Match(20_794).store(1877, "continuation");
	await new Match(20_181, "megaplay").store(20_181, "id");
	await new Match(102_427).store(4806, "id");
	await new Match(114_448).store(4806, "id");

	// Right matches whose series carries another entry's AniList ID, or none.
	await new Match(20_590).store(728, "id");
	await new Match(1367).store(979, "title");
	await new Match(104_578).store(1585, "continuation");

	const dropped = await aniKotoCatalog.dropMisfiled(10);

	expect(dropped.toSorted((left, right) => left - right)).toEqual([20_181, 20_794, 114_448]);

	const kept = [
		[1367, "anikoto"],
		[15_061, "anikoto"],
		[20_181, "megaplay"],
		[20_590, "anikoto"],
		[102_427, "anikoto"],
		[104_578, "anikoto"],
	];

	const mapped = await db.select().from(providerMapping).orderBy(asc(providerMapping.anilistId));

	const listed = await db.select().from(providerEpisodes).orderBy(asc(providerEpisodes.anilistId));

	const dubbed = await db.select().from(episodeDub).orderBy(asc(episodeDub.anilistId));

	expect(mapped.map((row) => [row.anilistId, row.provider])).toEqual(kept);
	expect(listed.map((row) => [row.anilistId, row.provider])).toEqual(kept);
	expect(dubbed.map((row) => row.anilistId)).toEqual([1367, 15_061, 20_590, 102_427, 104_578]);

	expect(await aniKotoCatalog.dropMisfiled(10)).toEqual([]);
});

test("dropMisfiled takes at most its limit of wrong matches at a time", async () => {
	await new Match(20_181).store(1877, "title");
	await new Match(114_448).store(4806, "id");

	expect(await aniKotoCatalog.dropMisfiled(1)).toEqual([20_181]);
	expect(await aniKotoCatalog.dropMisfiled(1)).toEqual([114_448]);
	expect(await aniKotoCatalog.dropMisfiled(1)).toEqual([]);
});
