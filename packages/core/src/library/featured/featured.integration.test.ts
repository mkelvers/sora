import { beforeEach, describe, expect, test } from "bun:test";

import { addProfiles } from "../../../test/fixtures";
import { db } from "../../database/client";
import { animeSearch } from "../../database/schema/catalog";
import { episodeProgress, featuredPick, seriesState } from "../../database/schema/library";
import { providerEpisodes } from "../../database/schema/playback";
import { series, titleEpisode } from "../../database/schema/series";
import { featured } from "./featured";
import { numberOf, slideCount } from "./rotation";

describe("the season a featured title opens", () => {
	const now = new Date();
	const profile = `featured-test-${crypto.randomUUID()}`;
	const first = `${profile}-season-1`;
	const second = `${profile}-season-2`;
	const third = `${profile}-season-3`;

	const fillers = Array.from({ length: slideCount - 1 }, (_, index) => `${profile}-other-${index}`);

	const start = async () => {
		const cards = await featured.list(profile, now);

		return cards.find((card) => card.id === third)?.start_id;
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

	const complete = (seriesId: string) =>
		db.insert(seriesState).values({
			addedAt: now,
			seriesId,
			status: "completed",
			statusChangedAt: now,
			userId: profile,
		});

	beforeEach(async () => {
		const base = -Math.floor(Math.random() * 1_000_000_000) - 1;

		const titles = [first, second, third, ...fillers].map((id, index) => {
			let key = id;

			if (!fillers.includes(id)) {
				key = profile;
			}

			return {
				anilistId: base - index,
				id,
				key,
				startDate: `${2020 + index}-01-01`,
			};
		});

		await addProfiles(profile);
		await db.insert(series).values(
			titles.map((title) => ({
				...title,
				backdropUrl: "https://image.tmdb.org/t/p/original/backdrop.jpg",
				kind: "standalone" as const,
				laidOutAt: now,
				logoUrl: "https://image.tmdb.org/t/p/original/logo.png",
				status: "FINISHED" as const,
				title: title.id,
			})),
		);
		await db.insert(animeSearch).values(
			titles.map(({ anilistId, startDate }) => ({
				anilistId,
				format: "TV" as const,
				genres: [],
				isAdult: false,
				popularity: 0,
				searchText: `featured ${anilistId}`,
				startDate,
				synonyms: [],
				trending: 0,
				updatedAt: now,
			})),
		);
		await db.insert(titleEpisode).values(
			titles.flatMap(({ id }) =>
				[1, 2, 3].map((number) => ({
					number,
					seriesId: id,
				})),
			),
		);
		await db.insert(providerEpisodes).values(
			titles.map(({ anilistId }) => ({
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
		await complete(first);
		expect(await start()).toBe(second);
	});

	test("is the one in progress, though an earlier one was never completed", async () => {
		await play(second, 2, 1);
		expect(await start()).toBe(second);
	});

	test("is the one played last when several are in progress", async () => {
		await play(first, 1, 60);
		await play(third, 2, 1);
		expect(await start()).toBe(third);
	});
});
