import { beforeAll, describe, expect, test } from "bun:test";

import { day, sequence } from "@sora/shared";
import { and, eq } from "drizzle-orm";

import { addProfiles } from "../../../test/fixtures";
import { db } from "../../database/client";
import { anime, animeSearch, animeSearchTag } from "../../database/schema/catalog";
import { list, seriesState, seriesRating } from "../../database/schema/library";
import { series, titleEpisode } from "../../database/schema/series";
import { ExportDocumentSchema, LibraryImportSchema } from "../../models/transfer";
import { lists } from "../lists/lists";
import { progress } from "../progress/progress";
import { ratings } from "../ratings/ratings";
import { watchlist } from "../watchlist/watchlist";
import { exportLibrary } from "./exporter";
import { importLibrary, undoImport } from "./transfer";

/** When a profile's titles were added and last changed, by series ID. */
class Dates {
	readonly #rows: Map<
		string,
		{
			addedAt: Date | null;
			changedAt: Date | null;
		}
	>;

	constructor(
		rows: Map<
			string,
			{
				addedAt: Date | null;
				changedAt: Date | null;
			}
		>,
	) {
		this.#rows = rows;
	}

	static async of(userId: string): Promise<Dates> {
		const rows = await db
			.select({
				addedAt: seriesState.addedAt,
				changedAt: seriesState.statusChangedAt,
				seriesId: seriesState.seriesId,
			})
			.from(seriesState)
			.where(eq(seriesState.userId, userId));

		return new Dates(new Map(rows.map((row) => [row.seriesId, row])));
	}

	static async count(userId: string) {
		return await db.$count(seriesState, eq(seriesState.userId, userId));
	}

	iso(title: { seriesId: string } | undefined, field: "addedAt" | "changedAt") {
		return this.#rows.get(title?.seriesId ?? "")?.[field]?.toISOString();
	}
}

interface Title {
	anilistId: number;
	malId: number;
	released: number;
	seriesId: string;
}

describe("library import and export", () => {
	const profile = `transfer-test-${crypto.randomUUID()}`;
	const now = new Date();
	const firstAnilistId = 2_000_000_000 + Math.floor(Math.random() * 100_000_000);
	const firstMalId = 900_000_000 + Math.floor(Math.random() * 90_000_000);

	const titles: Title[] = [3, 4, 5].map((released, index) => ({
		anilistId: firstAnilistId + index,
		malId: firstMalId + index,
		released,
		seriesId: `${profile}-${index}`,
	}));

	beforeAll(async () => {
		await addProfiles(profile);
		await db.insert(anime).values(
			titles.map((title) => ({
				anilistId: title.anilistId,
				media: {
					averageScore: null,
					bannerImage: null,
					countryOfOrigin: null,
					coverImage: null,
					description: null,
					duration: null,
					endDate: null,
					episodes: title.released,
					format: "TV" as const,
					genres: [],
					id: title.anilistId,
					idMal: title.malId,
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
					status: "FINISHED" as const,
					studios: null,
					synonyms: [],
					tags: [],
					title: {
						english: `Transfer test ${title.anilistId}`,
						native: null,
						romaji: null,
					},
				},
				refreshedAt: now,
			})),
		);
		await db.insert(animeSearch).values(
			titles.slice(0, 2).map((title) => ({
				anilistId: title.anilistId,
				averageScore: 81,
				duration: 24,
				english: "Transfer test",
				episodes: title.released,
				format: "TV" as const,
				genres: ["Fantasy", "Adventure"],
				isAdult: false,
				popularity: 10,
				searchText: `transfer test ${title.anilistId}`,
				seasonYear: 2020,
				source: "MANGA" as const,
				studios: ["Test studio"],
				synonyms: [],
				trending: 0,
				updatedAt: now,
			})),
		);
		await db.insert(animeSearchTag).values(
			titles.slice(0, 2).flatMap((title) => [
				{
					adult: false,
					anilistId: title.anilistId,
					rank: 90,
					spoiler: false,
					tag: "Isekai",
				},
				{
					adult: false,
					anilistId: title.anilistId,
					rank: 60,
					spoiler: false,
					tag: "Magic",
				},
				{
					adult: false,
					anilistId: title.anilistId,
					rank: 59,
					spoiler: false,
					tag: "A minor theme",
				},
				{
					adult: false,
					anilistId: title.anilistId,
					rank: 100,
					spoiler: true,
					tag: "Secret ending",
				},
			]),
		);
		await db.insert(series).values(
			titles.map((title) => ({
				anilistId: title.anilistId,
				id: title.seriesId,
				key: `anilist:${title.anilistId}`,
				kind: "standalone" as const,
				laidOutAt: now,
				overview: "A test of moving between Soras.",
				status: "FINISHED" as const,
				title: `Transfer test ${title.anilistId}`,
			})),
		);
		await db.insert(titleEpisode).values(
			titles.flatMap((title) =>
				Array.from(
					{
						length: title.released,
					},
					(_, index) => ({
						airedAt: new Date(now.getTime() - (title.released - index) * day),
						number: index + 1,
						seriesId: title.seriesId,
					}),
				),
			),
		);
	});

	const file = (history: boolean) => {
		const played = [
			{
				anilist_id: titles[0]?.anilistId ?? 0,
				duration_seconds: 1400,
				episode: 1,
				finished: true,
				position_seconds: 1400,
				rewatch: false,
				watched_at: now.toISOString(),
			},
		].filter(() => history);

		return {
			document: {
				exported_at: now.toISOString(),
				format: "sora-library" as const,
				history: played,
				version: 1 as const,
				watchlist: [
					{
						added_at: now.toISOString(),
						anilist_id: titles[0]?.anilistId ?? 0,
						status: "watching" as const,
						title: "First",
					},
					{
						added_at: now.toISOString(),
						anilist_id: titles[1]?.anilistId ?? 0,
						status: "plan_to_watch" as const,
						title: "Second",
					},
				],
			},
			source: "sora" as const,
		};
	};

	test("adds a file's watchlist and history", async () => {
		const report = await importLibrary(profile, file(true));

		expect(report.watchlist_added).toBe(2);
		expect(report.episodes_added).toBe(1);
		expect(report.not_in_sora_count).toBe(0);
	});

	test("changes nothing when the same file is imported again", async () => {
		await importLibrary(profile, file(true));
		const report = await importLibrary(profile, file(true));

		expect(report.watchlist_added).toBe(0);
		expect(report.watchlist_kept).toBe(2);
		expect(report.episodes_added).toBe(0);
	});

	test("keeps the status a title already has", async () => {
		await importLibrary(profile, file(true));
		await db
			.update(seriesState)
			.set({ status: "completed" })
			.where(
				and(eq(seriesState.userId, profile), eq(seriesState.seriesId, titles[0]?.seriesId ?? "")),
			);
		await importLibrary(profile, file(false));

		const [row] = await db
			.select({ status: seriesState.status })
			.from(seriesState)
			.where(
				and(eq(seriesState.userId, profile), eq(seriesState.seriesId, titles[0]?.seriesId ?? "")),
			);

		expect(row?.status).toBe("completed");
	});

	test("exports what was imported, by AniList ID", async () => {
		await importLibrary(profile, file(true));
		const exported = await exportLibrary(profile);

		expect(exported.format).toBe("sora-library");
		const wanted = titles.slice(0, 2).map((title) => title.anilistId);
		expect(exported.titles.map((title) => title.anilist_id)).toEqual(wanted);
		expect(exported.titles.map((title) => title.episodes.length)).toEqual([1, 0]);
	});

	test("marks every released episode of a completed MyAnimeList title and reports unknown ones", async () => {
		const third = titles.at(2);

		const xml = `<myanimelist>
			<anime><series_animedb_id>${third?.malId}</series_animedb_id><series_title>Third</series_title><my_status>Completed</my_status><my_watched_episodes>0</my_watched_episodes></anime>
			<anime><series_animedb_id>999999999</series_animedb_id><series_title>Not held</series_title><my_status>Watching</my_status><my_watched_episodes>2</my_watched_episodes></anime>
		</myanimelist>`;

		const report = await importLibrary(profile, {
			source: "myanimelist",
			xml,
		});

		expect(report.watchlist_added).toBe(1);
		expect(report.episodes_added).toBe(third?.released ?? -1);
		expect(report.not_in_sora_count).toBe(1);
		expect(report.not_in_sora[0]).toEqual({
			anilist_id: null,
			title: "Not held",
		});
	});

	test("keeps the dates a list gives instead of the time of the import", async () => {
		const dated = `transfer-test-${crypto.randomUUID()}`;
		await addProfiles(dated);

		const [first, second, third] = titles;

		const xml = `<myanimelist>
			<anime><series_animedb_id>${first?.malId}</series_animedb_id><my_status>Completed</my_status><my_watched_episodes>0</my_watched_episodes><my_start_date>2019-03-04</my_start_date><my_finish_date>2019-04-01</my_finish_date></anime>
			<anime><series_animedb_id>${second?.malId}</series_animedb_id><my_status>Watching</my_status><my_watched_episodes>1</my_watched_episodes><my_start_date>2021-00-00</my_start_date><my_finish_date>0000-00-00</my_finish_date></anime>
			<anime><series_animedb_id>${third?.malId}</series_animedb_id><my_status>Plan to Watch</my_status><my_watched_episodes>0</my_watched_episodes><my_start_date>2999-01-01</my_start_date><my_finish_date>0000-00-00</my_finish_date></anime>
		</myanimelist>`;

		const before = new Date();
		await importLibrary(dated, {
			source: "myanimelist",
			xml,
		});
		const byId = await Dates.of(dated);

		expect(byId.iso(first, "addedAt")).toBe("2019-03-04T00:00:00.000Z");
		expect(byId.iso(first, "changedAt")).toBe("2019-04-01T00:00:00.000Z");
		expect(byId.iso(second, "addedAt")).toBe("2021-01-01T00:00:00.000Z");
		const future = new Date(byId.iso(third, "addedAt") ?? 0).getTime();
		expect(future).toBeGreaterThanOrEqual(before.getTime());
		expect(future).toBeLessThanOrEqual(Date.now());
	});

	test("round trips when each title's status last changed", async () => {
		await importLibrary(profile, file(true));
		const [title] = titles;
		const changed = new Date("2024-02-03T04:05:06.000Z");
		await db
			.update(seriesState)
			.set({ statusChangedAt: changed })
			.where(and(eq(seriesState.userId, profile), eq(seriesState.seriesId, title?.seriesId ?? "")));
		const exported = await exportLibrary(profile);
		expect(
			exported.titles.find((entry) => entry.anilist_id === title?.anilistId)?.status_changed_at,
		).toBe(changed.toISOString());

		const other = `transfer-test-${crypto.randomUUID()}`;
		await addProfiles(other);

		await importLibrary(other, {
			document: exported,
			source: "sora",
		});

		const [row] = await db
			.select({ changedAt: seriesState.statusChangedAt })
			.from(seriesState)
			.where(and(eq(seriesState.userId, other), eq(seriesState.seriesId, title?.seriesId ?? "")));

		expect(row?.changedAt?.toISOString()).toBe(changed.toISOString());
	});

	test("rejects an import that is not valid", async () => {
		await expect(
			importLibrary(profile, {
				source: "anilist",
				username: "",
			}),
		).rejects.toThrow();
	});

	test("undoes the latest import, once", async () => {
		const other = `${profile}-undo`;
		await addProfiles(other);

		const report = await importLibrary(other, file(true));
		expect(report.import_id).not.toBeNull();

		expect(await undoImport(other, "someone-elses")).toEqual({
			episodes_removed: 0,
			list_titles_removed: 0,
			lists_removed: 0,
			ratings_removed: 0,
			watchlist_removed: 0,
		});
		expect(await undoImport(other, report.import_id ?? "")).toEqual({
			episodes_removed: 1,
			list_titles_removed: 0,
			lists_removed: 0,
			ratings_removed: 0,
			watchlist_removed: 2,
		});
		const remaining = await exportLibrary(other);
		expect(remaining.titles).toHaveLength(0);
		expect(await undoImport(other, report.import_id ?? "")).toEqual({
			episodes_removed: 0,
			list_titles_removed: 0,
			lists_removed: 0,
			ratings_removed: 0,
			watchlist_removed: 0,
		});
	});

	test("exports one entry per title and restores missing ratings without replacing existing ones", async () => {
		const source = `transfer-source-${crypto.randomUUID()}`;
		const target = `transfer-target-${crypto.randomUUID()}`;
		await addProfiles(source, target);
		const [first, , third] = titles;

		if (!first || !third) {
			throw new Error("Missing test titles");
		}

		const ratedAt = new Date("2024-01-02T03:04:05.000Z");
		await importLibrary(source, file(true));
		await db.insert(seriesRating).values([
			{
				ratedAt,
				rating: 5,
				seriesId: first.seriesId,
				userId: source,
			},
			{
				ratedAt,
				rating: 1,
				seriesId: third.seriesId,
				userId: source,
			},
		]);
		await ratings.set(target, first.seriesId, 2);
		const exported = await exportLibrary(source);

		expect(ExportDocumentSchema.parse(exported)).toEqual(exported);
		expect(exported.version).toBe(3);
		expect(exported.titles).toHaveLength(3);
		expect(exported.titles.at(0)).toEqual({
			added_at: now.toISOString(),
			anilist_id: first.anilistId,
			anilist_score_out_of_100: 81,
			based_on: "MANGA",
			english_title: "Transfer test",
			episodes: [
				{
					episode: 1,
					finished: true,
					last_watched_at: now.toISOString(),
					length_seconds: 1400,
					rewatch: false,
					stopped_at_seconds: 1400,
				},
			],
			episodes_total: 3,
			episodes_watched: 1,
			format: "TV",
			genres: ["Fantasy", "Adventure"],
			japanese_title: null,
			lists: [],
			minutes_per_episode: 24,
			my_rating_out_of_5: 5,
			rated_at: ratedAt.toISOString(),
			rewatch_started_at: null,
			romaji_title: null,
			status: "watching",
			status_changed_at: now.toISOString(),
			studios: ["Test studio"],
			synopsis: "A test of moving between Soras.",
			tags: ["Isekai", "Magic"],
			title: `Transfer test ${first.anilistId}`,
			year: 2020,
		});
		expect(exported.titles.at(2)).toMatchObject({
			anilist_id: third.anilistId,
			genres: [],
			my_rating_out_of_5: 1,
			status: null,
			year: null,
		});
		expect(exported.taste_by_genre).toEqual(
			["Adventure", "Fantasy"].map((genre) => ({
				completed: 0,
				dropped: 0,
				genre,
				my_average_rating_out_of_5: 5,
				titles: 2,
			})),
		);

		const report = await importLibrary(target, {
			document: exported,
			source: "sora",
		});

		expect(report.ratings_added).toBe(1);
		expect(await ratings.get(target, first.seriesId)).toEqual({ rating: 2 });
		const restored = await exportLibrary(target);
		expect(restored.titles.find((title) => title.anilist_id === third.anilistId)).toEqual(
			exported.titles.at(2),
		);

		const undone = await undoImport(target, report.import_id ?? "");
		expect(undone).toEqual({
			episodes_removed: 1,
			list_titles_removed: 0,
			lists_removed: 0,
			ratings_removed: 1,
			watchlist_removed: 2,
		});
		expect(await ratings.get(target, third.seriesId)).toEqual({ rating: null });
		expect(await ratings.get(target, first.seriesId)).toEqual({ rating: 2 });
	});

	test("puts the title and what the person did with it before the show's details", async () => {
		await importLibrary(profile, file(true));
		const exported = ExportDocumentSchema.parse(await exportLibrary(profile));
		const keys = Object.keys(exported.titles.at(0) ?? {});

		expect(Object.keys(exported).at(-1)).toBe("titles");
		expect(keys.at(0)).toBe("title");
		expect(keys.indexOf("status")).toBeLessThan(keys.indexOf("synopsis"));
		expect(keys.at(-1)).toBe("episodes");
	});

	test("moves a whole library, with its lists and a rewatch, into an empty profile and back out", async () => {
		const source = `transfer-source-${crypto.randomUUID()}`;
		const target = `transfer-target-${crypto.randomUUID()}`;
		await addProfiles(source, target);
		const [first, second, third] = titles;

		const missing = !first || !second || !third;

		if (missing) {
			throw new Error("Missing test titles");
		}

		await importLibrary(source, file(true));
		await ratings.set(source, second.seriesId, 4);
		await progress.rewatch(source, first.seriesId);
		await progress.save(
			source,
			{
				episode: 1,
				seriesId: first.seriesId,
			},
			{
				duration_seconds: 1400,
				finished: false,
				position_seconds: 300,
			},
		);

		const isekai = await lists.create(source, { name: "Isekai" });
		const sad = await lists.create(source, { name: "Sad" });
		const empty = await lists.create(source, { name: "Empty" });

		// A test is one transaction, in which every list is made at the same moment.
		await sequence.all([isekai, sad, empty], async ({ id }, index) => {
			await db
				.update(list)
				.set({ createdAt: new Date(now.getTime() + index) })
				.where(eq(list.id, id));
		});
		await lists.addTitle(source, isekai.id, first.seriesId);
		await lists.addTitle(source, sad.id, first.seriesId);
		await lists.addTitle(source, sad.id, third.seriesId);
		await watchlist.remove(source, third.seriesId);

		const exported = await exportLibrary(source, now);
		expect(exported.lists).toEqual(["Isekai", "Sad", "Empty"]);
		expect(exported.titles.map((title) => title.lists)).toEqual([["Isekai", "Sad"], [], ["Sad"]]);
		expect(exported.titles.at(0)?.rewatch_started_at).not.toBeNull();

		const report = await importLibrary(target, {
			document: exported,
			source: "sora",
		});

		expect(report).toMatchObject({
			episodes_added: 2,
			list_titles_added: 3,
			lists_added: 3,
			ratings_added: 1,
			watchlist_added: 2,
		});
		expect(await exportLibrary(target, now)).toEqual(exported);

		const resumed = await progress.series(target, first.seriesId);
		expect(resumed.episodes).toMatchObject([{ position_seconds: 300 }]);

		const repeated = await importLibrary(target, {
			document: exported,
			source: "sora",
		});

		expect(repeated.import_id).toBeNull();
		expect(await exportLibrary(target, now)).toEqual(exported);
	});

	test("Undo leaves nothing of an import into an empty profile", async () => {
		const source = `transfer-source-${crypto.randomUUID()}`;
		const target = `transfer-target-${crypto.randomUUID()}`;
		await addProfiles(source, target);
		const [first] = titles;

		if (!first) {
			throw new Error("Missing test title");
		}

		await importLibrary(source, file(true));
		await progress.rewatch(source, first.seriesId);
		await lists.create(source, {
			name: "Isekai",
			series_id: first.seriesId,
		});

		const empty = await exportLibrary(target, now);

		const report = await importLibrary(target, {
			document: await exportLibrary(source),
			source: "sora",
		});

		expect(await undoImport(target, report.import_id ?? "")).toEqual({
			episodes_removed: 1,
			list_titles_removed: 1,
			lists_removed: 1,
			ratings_removed: 0,
			watchlist_removed: 2,
		});
		expect(await exportLibrary(target, now)).toEqual(empty);
		expect(await Dates.count(target)).toBe(0);
	});

	test("merges into a list of the same name, and Undo keeps what was there", async () => {
		const source = `transfer-source-${crypto.randomUUID()}`;
		const target = `transfer-target-${crypto.randomUUID()}`;
		await addProfiles(source, target);
		const [first, second, third] = titles;

		const missing = !first || !second || !third;

		if (missing) {
			throw new Error("Missing test titles");
		}

		const theirs = await lists.create(source, {
			name: "ISEKAI",
			series_id: first.seriesId,
		});

		await lists.addTitle(source, theirs.id, second.seriesId);
		await lists.create(source, {
			name: "Sad",
			series_id: first.seriesId,
		});

		const mine = await lists.create(target, {
			name: "Isekai",
			series_id: second.seriesId,
		});

		const report = await importLibrary(target, {
			document: await exportLibrary(source),
			source: "sora",
		});

		expect(report).toMatchObject({
			list_titles_added: 2,
			lists_added: 1,
		});

		const merged = await lists.list(target);
		expect(merged.map(({ name }) => name)).toEqual(["Isekai", "Sad"]);
		expect(merged.at(0)?.series_ids.toSorted()).toEqual([first.seriesId, second.seriesId]);

		// A list the person has since added to is theirs now.
		await lists.addTitle(target, merged.at(1)?.id ?? "", third.seriesId);

		expect(await undoImport(target, report.import_id ?? "")).toMatchObject({
			list_titles_removed: 2,
			lists_removed: 0,
		});
		expect(await lists.list(target)).toEqual([
			{
				id: mine.id,
				name: "Isekai",
				series_ids: [second.seriesId],
			},
			{
				id: merged.at(1)?.id ?? "",
				name: "Sad",
				series_ids: [third.seriesId],
			},
		]);
	});

	test("never puts a title the person is already watching into a rewatch", async () => {
		const source = `transfer-source-${crypto.randomUUID()}`;
		const target = `transfer-target-${crypto.randomUUID()}`;
		await addProfiles(source, target);
		const [first] = titles;

		if (!first) {
			throw new Error("Missing test title");
		}

		const address = {
			episode: 2,
			seriesId: first.seriesId,
		};

		const halfway = {
			duration_seconds: 1400,
			finished: false,
			position_seconds: 700,
		};

		await importLibrary(source, file(true));
		await progress.rewatch(source, first.seriesId);
		await progress.save(source, address, halfway);
		await progress.save(target, address, halfway);

		const report = await importLibrary(target, {
			document: await exportLibrary(source),
			source: "sora",
		});

		expect(report.episodes_added).toBe(1);

		const after = await exportLibrary(target);
		const kept = after.titles.at(0);
		expect(kept?.rewatch_started_at).toBeNull();
		expect(kept?.episodes.map(({ episode, rewatch }) => [episode, rewatch])).toEqual([
			[1, false],
			[2, false],
		]);
	});

	test("still imports a version 2 file, with the rewatch it was in the middle of", async () => {
		const target = `transfer-target-${crypto.randomUUID()}`;
		await addProfiles(target);
		const [first] = titles;

		if (!first) {
			throw new Error("Missing test title");
		}

		const { document } = file(true);
		const [played] = document.history;

		if (!played) {
			throw new Error("Missing test history");
		}

		const request = LibraryImportSchema.parse({
			document: {
				...document,
				history: [
					played,
					{
						...played,
						finished: false,
						position_seconds: 300,
						rewatch: true,
						watched_at: "2026-01-02T03:04:05.000Z",
					},
				],
				ratings: [
					{
						anilist_id: first.anilistId,
						rated_at: "2024-01-02T03:04:05.000Z",
						rating: 5,
					},
				],
				taste: {
					average_rating: 5,
					genres: [],
					interpretation: ["Ratings are the profile's personal opinion."],
					rated_count: 1,
					tags: [],
				},
				titles: [
					{
						anilist_id: first.anilistId,
						franchise_key: `anilist:${first.anilistId}`,
						metadata: null,
						title: "First",
					},
				],
				version: 2,
			},
			source: "sora",
		});

		const report = await importLibrary(target, request);

		expect(report).toMatchObject({
			episodes_added: 2,
			ratings_added: 1,
			watchlist_added: 2,
		});

		const restored = await exportLibrary(target);
		expect(restored.titles.at(0)).toMatchObject({
			my_rating_out_of_5: 5,
			rewatch_started_at: "2026-01-02T03:04:05.000Z",
			status: "watching",
		});
	});

	test("imports a rating-only file once and keeps a later rating when Undo runs", async () => {
		const source = `transfer-source-${crypto.randomUUID()}`;
		const target = `transfer-target-${crypto.randomUUID()}`;
		await addProfiles(source, target);
		const [first] = titles;

		if (!first) {
			throw new Error("Missing test title");
		}

		await ratings.set(source, first.seriesId, 4);
		const exported = await exportLibrary(source);
		expect(exported.titles).toHaveLength(1);
		expect(exported.titles.at(0)).toMatchObject({
			episodes: [],
			my_rating_out_of_5: 4,
			status: null,
		});

		const report = await importLibrary(target, {
			document: exported,
			source: "sora",
		});

		expect(report.ratings_added).toBe(1);
		expect(report.import_id).not.toBeNull();
		await ratings.set(target, first.seriesId, 5);
		expect(await undoImport(target, report.import_id ?? "")).toEqual({
			episodes_removed: 0,
			list_titles_removed: 0,
			lists_removed: 0,
			ratings_removed: 0,
			watchlist_removed: 0,
		});
		expect(await ratings.get(target, first.seriesId)).toEqual({ rating: 5 });

		const repeated = await importLibrary(target, {
			document: exported,
			source: "sora",
		});

		expect(repeated.ratings_added).toBe(0);
		expect(repeated.import_id).toBeNull();
		expect(await ratings.get(target, first.seriesId)).toEqual({ rating: 5 });
	});

	test("Undo preserves a rating reaffirmed after import, even with the same stars", async () => {
		const source = `transfer-source-${crypto.randomUUID()}`;
		const target = `transfer-target-${crypto.randomUUID()}`;
		await addProfiles(source, target);
		const [first] = titles;

		if (!first) {
			throw new Error("Missing test title");
		}

		await db.insert(seriesRating).values({
			ratedAt: new Date("2020-01-01T00:00:00.000Z"),
			rating: 4,
			seriesId: first.seriesId,
			userId: source,
		});

		const report = await importLibrary(target, {
			document: await exportLibrary(source),
			source: "sora",
		});

		await ratings.set(target, first.seriesId, 4);
		expect(report.import_id).not.toBeNull();
		const undone = await undoImport(target, report.import_id ?? "");
		expect(undone.ratings_removed).toBe(0);
		expect(await ratings.get(target, first.seriesId)).toEqual({ rating: 4 });
	});

	test("exports an empty profile without inventing preferences", async () => {
		const exported = await exportLibrary(`transfer-empty-${crypto.randomUUID()}`);
		expect(exported).toMatchObject({
			lists: [],
			taste_by_genre: [],
			titles: [],
		});
	});
});
