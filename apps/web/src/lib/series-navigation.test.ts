import { describe, expect, test } from "bun:test";

import type { storyContinuation } from "./series-navigation";
import { autoplayAddress, nextEpisodeAddress } from "./series-navigation";

const series = {
	episode_count: 26,
	id: "season-1",
	seasons: [
		{
			episode_count: 26,
			format: "TV",
			next_series_id: "season-2",
			series_id: "season-1",
		},
		{
			episode_count: 24,
			format: "TV",
			next_series_id: null,
			series_id: "season-2",
		},
	] satisfies Parameters<typeof storyContinuation>[0]["seasons"],
	specials: [],
};

describe("story playback navigation", () => {
	test("continues into the next season at the finale", () => {
		expect(nextEpisodeAddress(series, 26, null)).toEqual({
			episode: "1",
			seriesId: "season-2",
		});
	});

	test("prefers the provider's next episode and stops at a listing gap", () => {
		expect(nextEpisodeAddress(series, 25, 26)).toEqual({
			episode: "26",
			seriesId: "season-1",
		});
		expect(nextEpisodeAddress(series, 25, null)).toBeUndefined();
	});

	test("does not infer a sequel from the next dropdown option", () => {
		const unconfirmed = {
			...series,
			seasons: series.seasons.map((part) => ({
				...part,
				next_series_id: null,
			})),
		};

		expect(nextEpisodeAddress(unconfirmed, 26, null)).toBeUndefined();
	});

	test("does not skip unavailable story entries", () => {
		const upcoming = {
			...series,
			seasons: series.seasons.map((part) => {
				let episodeCount = 26;

				if (part.series_id === "season-2") {
					episodeCount = 0;
				}

				return {
					...part,
					episode_count: episodeCount,
				};
			}),
		};

		expect(nextEpisodeAddress(upcoming, 26, null)).toBeUndefined();
	});

	test("continues from a season into its special", () => {
		const finale = {
			...series,
			id: "season-2",
			seasons: series.seasons.map((part) => {
				if (part.series_id === "season-2") {
					return {
						...part,
						next_series_id: "special",
					};
				}

				return part;
			}),
			specials: [
				{
					episode_count: 1,
					format: "SPECIAL",
					next_series_id: null,
					series_id: "special",
				},
			],
		} satisfies Parameters<typeof storyContinuation>[0];

		expect(
			nextEpisodeAddress(
				{
					...finale,
					episode_count: 24,
				},
				24,
				null,
			),
		).toEqual({
			episode: "1",
			seriesId: "special",
		});
	});

	test("a side story outside the season picker cannot enter the main path", () => {
		expect(
			nextEpisodeAddress(
				{
					...series,
					episode_count: 4,
					id: "side-story",
				},
				4,
				null,
			),
		).toBeUndefined();
	});
});

describe("autoplay", () => {
	const short = {
		...series,
		episode_count: 3,
	};

	const skippedSecond = {
		episodes: [1, 3].map((episode) => ({
			episode,
			finished: true,
		})),
		finished: false,
		rewatch_started_at: null,
	};

	const nextEpisode = {
		episode: "3",
		seriesId: "season-1",
	};

	test("moves on to the next season after the last episode left to watch", () => {
		expect(autoplayAddress(short, 2, 3, skippedSecond)).toEqual({
			episode: "1",
			seriesId: "season-2",
		});
	});

	test("ends after the last episode left to watch when no season follows", () => {
		expect(
			autoplayAddress(
				{
					...short,
					id: "season-2",
				},
				2,
				3,
				skippedSecond,
			),
		).toBeUndefined();
	});

	test("plays the next episode while others are left to watch", () => {
		expect(
			autoplayAddress(short, 2, 3, {
				...skippedSecond,
				episodes: skippedSecond.episodes.slice(1),
			}),
		).toEqual(nextEpisode);
	});

	test("plays the next episode of a title that was already finished", () => {
		expect(
			autoplayAddress(short, 2, 3, {
				...skippedSecond,
				finished: true,
			}),
		).toEqual(nextEpisode);
	});

	test("plays the next episode during a rewatch", () => {
		expect(
			autoplayAddress(short, 2, 3, {
				...skippedSecond,
				rewatch_started_at: "2026-10-03T18:00:00.000Z",
			}),
		).toEqual(nextEpisode);
	});

	test("plays the next episode before the progress is known", () => {
		expect(autoplayAddress(short, 2, 3, undefined)).toEqual(nextEpisode);
	});
});
