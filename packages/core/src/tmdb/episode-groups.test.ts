import { expect, test } from "bun:test";

import type { Json } from "@sora/shared";

import { connect } from "./client";
import { getEpisodeGroups } from "./resources";

const episode = {
	air_date: "2022-10-08",
	episode_number: 13,
	id: 1,
	name: "Smack of Love and Revenge",
	order: 0,
	overview: null,
	runtime: 24,
	season_number: 5,
	still_path: null,
};

/** The paths TMDB was asked for, in order. */
const requests: string[] = [];

const { tmdb } = connect({
	fetch: (url) => {
		const path = url.pathname.replace("/3", "");
		requests.push(path);

		const responses = new Map(
			Object.entries<Json>({
				"/tv/1/episode_groups": { results: [] },
				"/tv/45790/episode_groups": {
					results: [
						{
							id: "anime-parts",
							type: 1,
						},
					],
				},
				"/tv/episode_group/anime-parts": {
					groups: [
						{
							episodes: [
								{
									...episode,
									episode_number: 25,
									id: 3,
									overview: "The Straw Hats plus Vivi &amp; Ace cross the desert.",
								},
							],
							name: "Part 3",
							order: 3,
						},
						{
							episodes: [
								{
									...episode,
									episode_number: 14,
									id: 2,
									order: 1,
								},
								episode,
							],
							name: "Part 2",
							order: 2,
						},
					],
				},
			}),
		);

		return Promise.resolve(Response.json(responses.get(path)));
	},
	store: {
		find: async () => {},
		save: async () => {},
	},
});

test("loads episode groups in order and retains canonical episode numbers", async () => {
	const arrangements = await getEpisodeGroups(45_790, tmdb);
	expect(
		arrangements.map((groups) =>
			groups.map((group) => ({
				episodes: group.episodes.map((entry) => `${entry.season_number}:${entry.episode_number}`),
				name: group.name,
			})),
		),
	).toEqual([
		[
			{
				episodes: ["5:13", "5:14"],
				name: "Part 2",
			},
			{
				episodes: ["5:25"],
				name: "Part 3",
			},
		],
	]);
	expect(requests).toEqual(["/tv/45790/episode_groups", "/tv/episode_group/anime-parts"]);
});

test("decodes the HTML codes TMDB sends in an overview", async () => {
	const [groups] = await getEpisodeGroups(45_790, tmdb);

	expect(groups?.at(-1)?.episodes.map((entry) => entry.overview)).toEqual([
		"The Straw Hats plus Vivi & Ace cross the desert.",
	]);
});

test("makes no detail requests for shows without episode groups", async () => {
	requests.length = 0;
	expect(await getEpisodeGroups(1, tmdb)).toEqual([]);
	expect(requests).toEqual(["/tv/1/episode_groups"]);
});
