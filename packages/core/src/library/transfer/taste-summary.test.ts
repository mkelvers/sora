import { describe, expect, test } from "bun:test";

import { LibraryExportSchema, ExportDocumentSchema } from "../../models/transfer";
import type { RichLibraryExport } from "../../models/transfer";
import { summarizeTaste } from "./taste-summary";

const ratedAt = "2024-01-01T00:00:00.000Z";

describe("exported taste evidence", () => {
	const titles: RichLibraryExport["titles"] = [["Fantasy", "Fantasy"], ["Fantasy"], ["Drama"]].map(
		(genres, index) => ({
			anilist_id: index + 1,
			franchise_key: `anilist:${index + 1}`,
			metadata: {
				english: null,
				episode_count: 12,
				format: "TV",
				genres,
				minutes_per_episode: 24,
				native: null,
				romaji: null,
				source: "MANGA",
				studios: [],
				tags: [
					{
						name: "Adventure",
						rank: 80,
					},
					{
						name: "Minor theme",
						rank: 59,
					},
				],
				year: 2020,
			},
			title: `Title ${index + 1}`,
		}),
	);

	test("separates ratings from viewing and counts each title once per group", () => {
		const taste = summarizeTaste({
			ratings: [
				{
					anilist_id: 1,
					rated_at: ratedAt,
					rating: 5,
				},
				{
					anilist_id: 2,
					rated_at: ratedAt,
					rating: 1,
				},
			],
			titles,
			watchlist: [
				{
					added_at: ratedAt,
					anilist_id: 1,
					status: "dropped",
					title: "First",
				},
				{
					added_at: ratedAt,
					anilist_id: 2,
					status: "completed",
					title: "Second",
				},
				{
					added_at: ratedAt,
					anilist_id: 3,
					status: "completed",
					title: "Third",
				},
			],
		});

		expect(taste.average_rating).toBe(3);
		expect(taste.rated_count).toBe(2);
		expect(taste.genres).toEqual([
			{
				anilist_ids: [3],
				average_rating: null,
				completed_count: 1,
				dropped_count: 0,
				name: "Drama",
				rated_count: 0,
				title_count: 1,
			},
			{
				anilist_ids: [1, 2],
				average_rating: 3,
				completed_count: 1,
				dropped_count: 1,
				name: "Fantasy",
				rated_count: 2,
				title_count: 2,
			},
		]);
		expect(taste.tags).toEqual([
			{
				anilist_ids: [1, 2, 3],
				average_rating: 3,
				completed_count: 2,
				dropped_count: 1,
				name: "Adventure",
				rated_count: 2,
				title_count: 3,
			},
		]);
	});

	test("keeps ratings without catalogue metadata in the overall average", () => {
		const taste = summarizeTaste({
			ratings: [
				{
					anilist_id: 1,
					rated_at: ratedAt,
					rating: 2,
				},
			],
			titles: [
				{
					anilist_id: 1,
					franchise_key: "anilist:1",
					metadata: null,
					title: "First",
				},
			],
			watchlist: [],
		});

		expect(taste.average_rating).toBe(2);
		expect(taste.rated_count).toBe(1);
		expect(taste.genres).toEqual([]);
		expect(taste.tags).toEqual([]);
	});

	test("accepts legacy exports and validates new ratings", () => {
		const legacy = {
			exported_at: ratedAt,
			format: "sora-library",
			history: [],
			version: 1,
			watchlist: [],
		};

		expect(LibraryExportSchema.safeParse(legacy).success).toBe(true);

		const rich = {
			...legacy,
			ratings: [
				{
					anilist_id: 1,
					rated_at: ratedAt,
					rating: 4,
				},
			],
			taste: summarizeTaste({
				ratings: [],
				titles: [],
				watchlist: [],
			}),
			titles: titles.slice(0, 1),
			version: 2,
		};

		expect(ExportDocumentSchema.safeParse(rich).success).toBe(true);
		expect(
			LibraryExportSchema.safeParse({
				...rich,
				version: 3,
			}).success,
		).toBe(false);

		for (const rating of [0, 6, 2.5]) {
			expect(
				LibraryExportSchema.safeParse({
					...rich,
					ratings: [
						{
							anilist_id: 1,
							rated_at: ratedAt,
							rating,
						},
					],
				}).success,
			).toBe(false);
		}

		expect(
			LibraryExportSchema.safeParse({
				...rich,
				ratings: [
					{
						anilist_id: 1,
						rated_at: "invalid",
						rating: 4,
					},
				],
			}).success,
		).toBe(false);
	});
});
