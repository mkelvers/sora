import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

import { eq, getTableName, sql } from "drizzle-orm";
import { Logger } from "graphile-worker";
import type { Job, JobHelpers } from "graphile-worker";

import * as search from "../catalog/queries/search";
import { searchText } from "../catalog/queries/titles";
import { db } from "../database/client";
import { anime, animeSearch, tmdbResponse } from "../database/schema/catalog";
import { series, titleRelation, tmdbMapping } from "../database/schema/series";
import { syncIndex, syncIndexTask } from "../scheduler/jobs/search";
import { titles } from "./queries";
import { shownTitles } from "./shown-title";

const first = {
	anilistId: 1,
	english: "Blue Box",
	romaji: "Ao no Hako",
	startDate: "2024-10-03",
};

const second = {
	anilistId: 2,
	english: null,
	romaji: "Ao no Hako Season 2",
	startDate: "2026-10-01",
	synonyms: ["Blue Box Season 2"],
};

const third = {
	anilistId: 3,
	english: null,
	romaji: "Ao no Hako Season 3",
	startDate: null,
	synonyms: ["Ao no Hako 3rd Season", "Blue Box Season 3"],
};

/** The catalogue the tests fill, in tables of their own. */
const catalogue = {
	async index(entry: {
		anilistId: number;
		english: string | null;
		romaji: string;
		startDate: string | null;
		synonyms?: string[];
	}) {
		const { synonyms = [], ...names } = entry;

		await db.insert(animeSearch).values({
			...names,
			genres: [],
			isAdult: false,
			// A less watched extra is never listed on its show's page.
			popularity: 2000,
			searchText: searchText([entry.english, entry.romaji, ...synonyms]),
			synonyms,
			trending: 0,
			updatedAt: new Date(),
		});
	},

	async store(anilistId: number, title: string, sequelId?: number) {
		const id = `series-${anilistId}`;

		await db.insert(series).values({
			anilistId,
			id,
			key: `anilist:${anilistId}`,
			kind: "standalone",
			laidOutAt: new Date(0),
			title,
		});

		if (sequelId !== undefined) {
			await db.insert(titleRelation).values({
				anilistId: sequelId,
				position: 0,
				relation: "SEQUEL",
				seriesId: id,
			});
		}
	},

	async describe(anilistId: number, format: "ONA" | "TV") {
		await db.insert(anime).values({
			anilistId,
			media: {
				averageScore: null,
				bannerImage: null,
				countryOfOrigin: null,
				coverImage: null,
				description: null,
				duration: null,
				endDate: null,
				episodes: null,
				format,
				genres: [],
				id: anilistId,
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
				status: "NOT_YET_RELEASED",
				studios: null,
				synonyms: [],
				tags: [],
				title: {
					english: null,
					native: null,
					romaji: `Anime ${anilistId}`,
				},
			},
			refreshedAt: new Date(),
		});
	},

	async shown() {
		const rows = await db
			.select({
				title: series.title,
			})
			.from(series)
			.orderBy(series.anilistId);

		return rows.map((row) => row.title);
	},

	async sync() {
		const job: Job = {
			attempts: 1,
			created_at: new Date(0),
			flags: null,
			id: "42",
			is_available: false,
			job_queue_id: null,
			key: null,
			last_error: null,
			locked_at: new Date(0),
			locked_by: "worker-1",
			max_attempts: 25,
			payload: {},
			priority: -1,
			revision: 0,
			run_at: new Date(0),
			task_id: 1,
			task_identifier: syncIndexTask,
			updated_at: new Date(0),
		};

		const helpers: JobHelpers = {
			abortPromise: Promise.withResolvers<never>().promise,
			abortSignal: new AbortController().signal,
			addJob: () => Promise.reject(new Error("A new title must not queue a job")),
			addJobs: () => Promise.reject(new Error("A new title must not queue jobs")),
			getQueueName: () => null,
			job,
			logger: new Logger(() => mock()),
			query: () => Promise.reject(new Error("The sync must not query through its job")),
			withPgClient: () => Promise.reject(new Error("The sync must not take a client")),
		};

		await syncIndex({}, helpers);
	},
};

beforeEach(async () => {
	// A refresh reads the whole catalogue. Keep it on the fixtures even when
	// the integration suite runs on a populated development database.
	await Promise.all(
		[anime, animeSearch, series, titleRelation, tmdbMapping, tmdbResponse].map((table) => {
			const name = sql.identifier(getTableName(table));

			return db.execute(sql`
				create temporary table ${name}
				(like public.${name} including all)
				on commit drop
			`);
		}),
	);
});

afterEach(() => {
	mock.restore();
});

test("a title AniList publishes in English reaches its series with the sync that learns it", async () => {
	await catalogue.index({
		anilistId: 4,
		english: null,
		romaji: "Sudachi no Maoujou",
		startDate: "2027-01-01",
	});
	await catalogue.store(4, "Sudachi no Maoujou");

	const request = spyOn(globalThis, "fetch");

	spyOn(search, "syncAnime").mockImplementation(async () => {
		await db
			.update(animeSearch)
			.set({ english: "The Fledgling Demon Lord's Starter Shop" })
			.where(eq(animeSearch.anilistId, 4));

		return {
			pages: 1,
			stored: 1,
		};
	});

	await catalogue.sync();

	expect(await catalogue.shown()).toEqual(["The Fledgling Demon Lord's Starter Shop"]);
	expect(request).not.toHaveBeenCalled();
});

test("a new season is shown by the synonym its prequels confirm, until AniList names it", async () => {
	await Promise.all([catalogue.index(first), catalogue.index(second), catalogue.index(third)]);
	await catalogue.store(1, "Blue Box", 2);
	await catalogue.store(2, "Ao no Hako Season 2", 3);
	await catalogue.store(3, "Ao no Hako Season 3");

	// The third season's own prequel has no English title; the one before it does.
	expect(await shownTitles.refresh()).toBe(2);
	expect(await catalogue.shown()).toEqual(["Blue Box", "Blue Box Season 2", "Blue Box Season 3"]);
	expect(await shownTitles.refresh()).toBe(0);

	await db
		.update(animeSearch)
		.set({ english: "Blue Box: The Final Serve" })
		.where(eq(animeSearch.anilistId, 3));

	expect(await shownTitles.refresh()).toBe(1);
	expect(await catalogue.shown()).toEqual([
		"Blue Box",
		"Blue Box Season 2",
		"Blue Box: The Final Serve",
	]);
});

test("a mini anime shown by its English synonym stays out of its show's seasons", async () => {
	await catalogue.index({
		anilistId: 6,
		english: "My Tiny Senpai",
		romaji: "Uchi no Kaisha no Chiisai Senpai no Hanashi",
		startDate: "2023-07-02",
	});
	await catalogue.index({
		anilistId: 7,
		english: null,
		romaji: "Uchi no Kaisha no Chiisai Senpai no Hanashi Mini Anime",
		startDate: "2023-07-08",
		synonyms: ["My Tiny Senpai Mini Anime"],
	});
	await catalogue.store(6, "My Tiny Senpai");
	await catalogue.store(7, "Uchi no Kaisha no Chiisai Senpai no Hanashi Mini Anime");
	await catalogue.describe(6, "TV");
	await catalogue.describe(7, "ONA");
	await db.update(series).set({ status: "NOT_YET_RELEASED" });
	await db.insert(titleRelation).values({
		anilistId: 7,
		position: 0,
		relation: "SIDE_STORY",
		seriesId: "series-6",
	});
	await db.insert(tmdbMapping).values({
		anilistId: 7,
		episodes: [],
		mediaType: "tv",
		resolvedAt: new Date(),
		seasonNumber: 0,
		tmdbId: 88,
	});
	await db.insert(tmdbResponse).values({
		data: { name: "My Tiny Senpai" },
		fetchedAt: new Date(),
		key: "show",
		path: "/tv/88",
	});

	await shownTitles.refresh();

	expect(await catalogue.shown()).toEqual(["My Tiny Senpai", "My Tiny Senpai Mini Anime"]);

	const { related, seasons } = await titles.get("series-6");

	expect(seasons.map((part) => part.series_id)).toEqual(["series-6"]);
	expect(related.map((part) => part.series_id)).toEqual(["series-7"]);
});

test("a stored series is renamed after the TMDB title it is matched to", async () => {
	await catalogue.index({
		anilistId: 5,
		english: null,
		romaji: "Kusunoki no Bannin",
		startDate: "2026-01-30",
		synonyms: ["Le gardien du camphrier", "The Keeper of the Camphor Tree"],
	});
	await catalogue.store(5, "Kusunoki no Bannin");

	await db.insert(tmdbMapping).values({
		anilistId: 5,
		episodes: [],
		mediaType: "movie",
		resolvedAt: new Date(),
		tmdbId: 77,
	});
	await db.insert(tmdbResponse).values([
		{
			data: { title: "楠の番人" },
			fetchedAt: new Date(0),
			key: "old",
			path: "/movie/77",
		},
		{
			data: { title: "The Keeper of the Camphor Tree" },
			fetchedAt: new Date(),
			key: "new",
			path: "/movie/77",
		},
	]);

	await shownTitles.refresh();

	expect(await catalogue.shown()).toEqual(["The Keeper of the Camphor Tree"]);
});

test("an entry not stored yet is confirmed by the prequels it is laid out with", async () => {
	await Promise.all([catalogue.index(first), catalogue.index(third)]);

	expect(await shownTitles.of([{ anilistId: 3 }])).toEqual(new Map([[3, "Ao no Hako Season 3"]]));
	expect(
		await shownTitles.of([
			{
				anilistId: 3,
				near: [1],
			},
		]),
	).toEqual(new Map([[3, "Blue Box Season 3"]]));
});

test("the English title still finds an entry by its romaji name", async () => {
	await Promise.all([catalogue.index(first), catalogue.index(second), catalogue.index(third)]);

	const found = await search.findAnime("ao no hako season 3", {});

	expect(found[0]?.anilistId).toBe(3);
});

test("a search result still being prepared has the title its series will have", async () => {
	await Promise.all([catalogue.index(first), catalogue.index(third)]);
	await catalogue.store(1, "Blue Box", 3);
	spyOn(search.animeIndex, "complete").mockResolvedValue(true);

	const { preparing } = await titles.browse({ search: "ao no hako season 3" });

	expect(preparing.find((entry) => entry.anilist_id === 3)?.title).toBe("Blue Box Season 3");
});
