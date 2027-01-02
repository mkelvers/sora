import { beforeEach, describe, expect, test } from "bun:test";

import { defined } from "@sora/shared";

import { addProfiles } from "../../../test/fixtures";
import { db } from "../../database/client";
import { anime } from "../../database/schema/catalog";
import { episodeProgress, featuredPick, seriesState } from "../../database/schema/library";
import { providerEpisodes } from "../../database/schema/playback";
import { series, titleEpisode, titleRelation } from "../../database/schema/series";
import { featured } from "./featured";
import { numberOf, slideCount } from "./rotation";

describe("the season a featured title opens", () => {
	const now = new Date();
	const profile = `featured-test-${crypto.randomUUID()}`;
	const mini = `${profile}-mini`;
	const recap = `${profile}-recap`;
	const first = `${profile}-season-1`;
	const second = `${profile}-season-2`;
	const third = `${profile}-season-3`;
	const fillers = Array.from({ length: slideCount - 1 }, (_, index) => `${profile}-other-${index}`);

	/** One show as AniList lists it: a web season and two TV seasons, with a mini and a recap between them. */
	const show = [
		{
			format: "ONA" as const,
			id: first,
			relation: {
				to: recap,
				type: "SUMMARY" as const,
			},
			title: "Featured",
		},
		{
			format: "ONA" as const,
			id: mini,
			relation: {
				to: first,
				type: "PARENT" as const,
			},
			title: "Featured Mini",
		},
		{
			format: "TV" as const,
			id: recap,
			title: "Featured Recap",
		},
		{
			format: "TV" as const,
			id: second,
			relation: {
				to: first,
				type: "PREQUEL" as const,
			},
			title: "Featured Season 2",
		},
		{
			format: "TV" as const,
			id: third,
			relation: {
				to: second,
				type: "PREQUEL" as const,
			},
			title: "Featured Season 3",
		},
	];

	const slide = async () => {
		const cards = await featured.list(profile, now);

		return cards.find((card) => card.id === third);
	};

	const start = async () => {
		const card = await slide();

		return card?.start_id;
	};

	const play = (seriesId: string, episode: number, minutesAgo: number) =>
		db.insert(episodeProgress).values({
			durationSeconds: 1400,
			episode,
			finished: false,
			positionSeconds: 100,
			seriesId,
			userId: profile,
			watchedAt: new Date(now.getTime() - minutesAgo * 60_000),
		});

	const finish = (seriesId: string) =>
		db.insert(episodeProgress).values(
			[1, 2, 3].map((episode) => ({
				durationSeconds: 1400,
				episode,
				finished: true,
				positionSeconds: 1400,
				seriesId,
				userId: profile,
				watchedAt: now,
			})),
		);

	const mark = (seriesId: string, status: "completed" | "watching") =>
		db.insert(seriesState).values({
			addedAt: now,
			seriesId,
			status,
			statusChangedAt: now,
			userId: profile,
		});

	beforeEach(async () => {
		const base = -Math.floor(Math.random() * 1_000_000_000) - 1;

		const entries = [
			...show.map((entry) => ({
				...entry,
				key: profile,
			})),
			...fillers.map((id) => ({
				format: "TV" as const,
				id,
				key: id,
				relation: undefined,
				title: id,
			})),
		].map((entry, index) => ({
			...entry,
			anilistId: base - index,
			startDate: `${2015 + index}-01-01`,
		}));

		const anilistIdOf = new Map(entries.map((entry) => [entry.id, entry.anilistId]));

		await addProfiles(profile);
		await db.insert(series).values(
			entries.map(({ anilistId, id, key, startDate, title }) => ({
				anilistId,
				backdropUrl: "https://image.tmdb.org/t/p/original/backdrop.jpg",
				id,
				key,
				kind: "tv" as const,
				laidOutAt: now,
				logoUrl: "https://image.tmdb.org/t/p/original/logo.png",
				startDate,
				status: "FINISHED" as const,
				title,
			})),
		);
		await db.insert(anime).values(
			entries.map(({ anilistId, format, title }) => ({
				anilistId,
				media: {
					averageScore: null,
					bannerImage: null,
					countryOfOrigin: null,
					coverImage: null,
					description: null,
					duration: null,
					endDate: null,
					episodes: 3,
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
					status: "FINISHED" as const,
					studios: null,
					synonyms: [],
					tags: [],
					title: {
						english: title,
						native: null,
						romaji: null,
					},
				},
				refreshedAt: now,
				status: "FINISHED" as const,
			})),
		);
		await db.insert(titleRelation).values(
			entries.flatMap(({ id, relation }) => {
				if (!relation) {
					return [];
				}

				return [
					{
						anilistId: defined(anilistIdOf.get(relation.to)),
						position: 0,
						relation: relation.type,
						seriesId: id,
					},
				];
			}),
		);
		await db.insert(titleEpisode).values(
			entries.flatMap(({ id }) =>
				[1, 2, 3].map((number) => ({
					number,
					seriesId: id,
				})),
			),
		);
		await db.insert(providerEpisodes).values(
			entries.map(({ anilistId }) => ({
				anilistId,
				fetchedAt: now,
				provider: "anikoto",
				units: [1, 2, 3].map((number) => ({
					languages: ["sub"],
					number,
				})),
			})),
		);
		await db.insert(featuredPick).values(
			[third, ...fillers].map((seriesId, position) => ({
				position,
				rotation: numberOf(now),
				seriesId,
				userId: profile,
			})),
		);
	});

	test("is the first one for a show the profile never watched", async () => {
		expect(await start()).toBe(first);
	});

	test("is the one after those the profile completed", async () => {
		await mark(first, "completed");
		expect(await start()).toBe(second);
	});

	test("is the one in progress, though an earlier one was never completed", async () => {
		await play(second, 2, 1);
		expect(await start()).toBe(second);
	});

	test("is the first one while only the mini is in progress", async () => {
		await play(mini, 1, 1);
		expect(await start()).toBe(first);
	});

	test("is never a recap, even once the season it retells is completed", async () => {
		await mark(first, "completed");
		await play(recap, 1, 1);
		expect(await start()).toBe(second);
	});

	test("is a web season in progress, though the one featured is on TV", async () => {
		await play(first, 1, 1);
		expect(await start()).toBe(first);
	});

	test("is the one played last when several are in progress", async () => {
		await play(first, 1, 60);
		await play(third, 2, 1);
		expect(await start()).toBe(third);
	});

	test("is the one the profile is caught up with, though an earlier one was never completed", async () => {
		await finish(second);
		await mark(second, "watching");
		expect(await slide()).toMatchObject({
			start_id: second,
			started: true,
		});
	});

	test("is the web season the profile is caught up with", async () => {
		await finish(first);
		await mark(first, "watching");
		expect(await slide()).toMatchObject({
			start_id: first,
			started: true,
		});
	});

	test("is the latest of several the profile is watching", async () => {
		await finish(first);
		await mark(first, "watching");
		await mark(second, "watching");
		expect(await slide()).toMatchObject({
			start_id: second,
			started: false,
		});
	});

	test("is not started for a profile that never watched the show", async () => {
		expect(await slide()).toMatchObject({
			start_id: first,
			started: false,
		});
	});
});
