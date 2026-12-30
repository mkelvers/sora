import { describe, expect, test } from "bun:test";

import { HttpClient } from "anime-sdk";

import { fetchSongs, playsIn, songsForEpisode } from "./themes";
import { danMachi, song } from "./themes.fixture";

/** AnimeThemes giving `responses` in turn, keeping what it was asked. */
class FakeAnimeThemes {
	readonly asked: unknown[] = [];
	readonly http: HttpClient;

	constructor(...responses: Response[]) {
		this.http = new HttpClient({
			transport: {
				fetch: (_url, init) => {
					this.asked.push(JSON.parse(String(init.body)));

					return Promise.resolve(responses.shift() ?? Response.error());
				},
			},
		});
	}
}

describe("fetchSongs", () => {
	test("lists each song once, with its audio and episodes", async () => {
		const { asked, http } = new FakeAnimeThemes(Response.json(danMachi));

		expect(await fetchSongs(http, 20_920)).toEqual([
			{
				audioUrl: "https://a.animethemes.moe/DanMachi-OP1.ogg",
				episodes: null,
				kind: "opening",
				slug: "OP1",
			},
			{
				audioUrl: "https://a.animethemes.moe/DanMachi-ED1.ogg",
				episodes: "2-5, 7-12",
				kind: "ending",
				slug: "ED1",
			},
			{
				audioUrl: "https://a.animethemes.moe/DanMachi-ED2.ogg",
				episodes: "6",
				kind: "ending",
				slug: "ED2",
			},
		]);

		expect(asked).toMatchObject([
			{
				variables: {
					id: [20_920],
				},
			},
		]);
	});

	test("waits out a rate limit", async () => {
		const { asked, http } = new FakeAnimeThemes(
			new Response("Too Many Requests", {
				headers: {
					"Retry-After": "0",
				},
				status: 429,
			}),
			Response.json(danMachi),
		);

		expect(await fetchSongs(http, 20_920)).toHaveLength(3);
		expect(asked).toHaveLength(2);
	});

	test("names the reason AnimeThemes gives for refusing a query", async () => {
		const { http } = new FakeAnimeThemes(
			Response.json({
				data: null,
				errors: [
					{
						message: 'Unknown field "findAnimeByExternalSite" on type "Query".',
					},
				],
			}),
		);

		await expect(fetchSongs(http, 20_920)).rejects.toThrow(
			'Unknown field "findAnimeByExternalSite" on type "Query".',
		);
	});
});

describe("playsIn", () => {
	test.each([
		["1-12", 5, true],
		["1-12", 13, false],
		["1-12, 14-25", 14, true],
		["1-12, 14-25", 13, false],
		["1206-", 1212, true],
		["1206-", 1205, false],
		["7, 12", 12, true],
		["7, 12", 8, false],
		[null, 3, true],
		["", 3, true],
	] as const)("%p includes episode %p: %p", (episodes, episode, expected) => {
		expect(playsIn(episodes, episode)).toBe(expected);
	});
});

describe("songsForEpisode", () => {
	test("takes the songs listed for the episode", () => {
		const songs = [
			song("opening", "OP1", "1-12"),
			song("opening", "OP2", "13-24"),
			song("ending", "ED1", "1-24"),
		];

		expect(songsForEpisode(songs, 14).map(({ slug }) => slug)).toEqual(["OP2", "ED1"]);
	});

	test("takes every song of a kind none is listed for, since episode lists are often unfinished", () => {
		// Mob Psycho 100: OP1 is listed for episodes 1–4 but opens all twelve.
		const songs = [song("opening", "OP1", "1-4"), song("ending", "ED1", "1-2, 4-7, 9-11")];

		expect(songsForEpisode(songs, 9).map(({ slug }) => slug)).toEqual(["OP1", "ED1"]);
	});

	test("takes none of a kind with many songs and none listed for the episode", () => {
		const songs = Array.from(
			{
				length: 30,
			},
			(_, index) => song("opening", `OP${index + 1}`, `${index * 10 + 1}-${index * 10 + 10}`),
		);

		expect(songsForEpisode(songs, 500)).toEqual([]);
	});
});
