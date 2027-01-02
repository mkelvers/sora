import { beforeEach, describe, expect, test } from "bun:test";

import { HttpClient } from "anime-sdk";

import type { AnimeDetailsFragment } from "../../anilist/graphql.generated";
import { toDetails } from "../../catalog/models/anime";
import { db } from "../../database/client";
import { anime } from "../../database/schema/catalog";
import { anikotoSeries } from "../../database/schema/playback";
import { media, series } from "./anikoto-catalog.fixture";
import { Search } from "./search";

/** An AniList entry to look for, on a site whose search finds nothing the mirror lacks. */
class Entry {
	readonly media: AnimeDetailsFragment;

	constructor(fields: Parameters<typeof media>[0], prequel?: Entry) {
		this.media = media(fields, prequel?.media);
	}

	async store() {
		await db.insert(anime).values({
			anilistId: this.media.id,
			media: this.media,
			refreshedAt: new Date(),
		});
	}

	async find() {
		return await new Search(toDetails(this.media)).find(
			new HttpClient({
				transport: {
					fetch: () => Promise.resolve(new Response("")),
				},
			}),
		);
	}
}

beforeEach(async () => {
	// Keep the queries on the fixtures, not the development database's catalogue.
	await db.execute(`
		create temporary table anime
		(like public.anime including all)
		on commit drop
	`);
	await db.execute(`
		create temporary table anikoto_series
		(like public.anikoto_series including all)
		on commit drop
	`);
});

describe("a series AniKoto files under another entry", () => {
	test("is not matched by a shared title, as for Flanders no Inu", async () => {
		await db.insert(anikotoSeries).values(
			series({
				anikotoId: 1869,
				anilistId: 1663,
				episodes: 52,
				format: "TV",
				malId: 1663,
				title: "3000 Leagues in Search of Mother",
				titles: ["3000 Leagues in Search of Mother", "World Masterpiece Theater"],
				year: 1976,
			}),
		);

		expect(
			await new Entry({
				episodes: 52,
				format: "TV",
				id: 2553,
				idMal: 2553,
				seasonYear: 1975,
				synonyms: ["World Masterpiece Theater"],
			}).find(),
		).toBeNull();
	});

	test("still holds later seasons, each from its own first episode, as for Aikatsu!", async () => {
		const first = new Entry({
			episodes: 50,
			format: "TV",
			id: 15_061,
			idMal: 15_061,
			seasonYear: 2012,
			title: {
				english: "Aikatsu!",
				native: null,
				romaji: "Aikatsu!",
			},
		});

		const second = new Entry(
			{
				episodes: 51,
				format: "TV",
				id: 20_181,
				idMal: null,
				seasonYear: 2013,
				synonyms: ["Aikatsu!"],
			},
			first,
		);

		const third = new Entry(
			{
				episodes: 51,
				format: "TV",
				id: 20_794,
				idMal: null,
				seasonYear: 2014,
			},
			second,
		);

		await first.store();
		await second.store();
		await db.insert(anikotoSeries).values(
			series({
				anikotoId: 1877,
				anilistId: 15_061,
				episodes: 178,
				format: "TV",
				malId: 15_061,
				title: "Aikatsu!",
				year: 2012,
			}),
		);

		expect(await first.find()).toMatchObject({
			episodeOffset: 0,
			method: "id",
		});
		expect(await second.find()).toMatchObject({
			anikotoId: "1877",
			episodeOffset: 50,
			method: "continuation",
		});
		expect(await third.find()).toMatchObject({
			anikotoId: "1877",
			episodeOffset: 101,
			method: "continuation",
		});
	});

	test("does not hold a film it has no episode for, as for Bocchi the Rock! Re:Re:", async () => {
		const first = new Entry({
			episodes: 1,
			format: "MOVIE",
			id: 165_253,
			idMal: 55_357,
			seasonYear: 2024,
		});

		await first.store();
		await db.insert(anikotoSeries).values(
			series({
				anikotoId: 7811,
				anilistId: 165_253,
				episodes: 1,
				format: "MOVIE",
				malId: 55_357,
				title: "Bocchi the Rock! Movie",
				titles: ["Bocchi the Rock! Movie", "Bocchi the Rock! Re:", "Bocchi the Rock! Re:Re:"],
				year: 2024,
			}),
		);

		expect(
			await new Entry(
				{
					episodes: 1,
					format: "MOVIE",
					id: 171_099,
					idMal: null,
					seasonYear: 2024,
					title: {
						english: null,
						native: null,
						romaji: "Bocchi the Rock! Re:Re:",
					},
				},
				first,
			).find(),
		).toBeNull();
	});
});

describe("a MyAnimeList ID", () => {
	test("shared by two parts finds the second after the first, as for Knights of the Zodiac", async () => {
		const first = new Entry({
			episodes: 6,
			format: "ONA",
			id: 102_427,
			idMal: 36_040,
			seasonYear: 2019,
		});

		await first.store();
		await db.insert(anikotoSeries).values(
			series({
				anikotoId: 4806,
				anilistId: 102_427,
				episodes: 12,
				format: "ONA",
				malId: 36_040,
				title: "Knights of the Zodiac: Saint Seiya",
			}),
		);

		expect(
			await new Entry(
				{
					episodes: 6,
					format: "ONA",
					id: 114_448,
					idMal: 36_040,
					seasonYear: 2020,
				},
				first,
			).find(),
		).toMatchObject({
			anikotoId: "4806",
			episodeOffset: 6,
			method: "continuation",
		});
	});

	test("is trusted over an AniList ID that is not an anime's, as for DAN DA DAN", async () => {
		await db.insert(anikotoSeries).values(
			series({
				anikotoId: 4,
				anilistId: 132_029,
				episodes: 12,
				format: "TV",
				malId: 57_334,
				title: "Dandadan",
				year: 2024,
			}),
		);

		expect(
			await new Entry({
				episodes: 12,
				format: "TV",
				id: 171_018,
				idMal: 57_334,
				seasonYear: 2024,
			}).find(),
		).toMatchObject({
			anikotoId: "4",
			method: "id",
		});
	});

	test("is trusted over the AniList ID of a spin-off, as for Rage of Bahamut: Genesis", async () => {
		await new Entry({
			format: "ONA",
			id: 98_629,
			idMal: 34_642,
		}).store();
		await db.insert(anikotoSeries).values(
			series({
				anikotoId: 728,
				anilistId: 98_629,
				episodes: 12,
				format: "TV",
				malId: 21_843,
				title: "Rage of Bahamut: Genesis",
				year: 2014,
			}),
		);

		expect(
			await new Entry({
				episodes: 12,
				format: "TV",
				id: 20_590,
				idMal: 21_843,
				seasonYear: 2014,
			}).find(),
		).toMatchObject({
			anikotoId: "728",
			method: "id",
		});
	});
});

test("a series AniKoto gives no IDs is matched by its title, as for Conan's eighth film", async () => {
	await db.insert(anikotoSeries).values(
		series({
			anikotoId: 979,
			format: "MOVIE",
			title: "Detective Conan Movie 08: Magician of the Silver Sky",
			year: 2004,
		}),
	);

	expect(
		await new Entry({
			episodes: 1,
			format: "MOVIE",
			id: 1367,
			idMal: 1367,
			seasonYear: 2004,
			synonyms: ["Detective Conan Movie 08: Magician of the Silver Sky"],
		}).find(),
	).toMatchObject({
		anikotoId: "979",
		method: "title",
	});
});
