import { describe, expect, test } from "bun:test";

import { HttpClient } from "anime-sdk";

import { AniKoto } from "./anikoto";
import { listing, listingTrack, seriesResponseOf, skipSegments, sources } from "./anikoto.fixture";
import type { ListedTrack } from "./anikoto.fixture";

const embedPage = "<html><head><title>File 23417 - MegaPlay</title></head></html>";

/**
 * A provider whose HTTP requests are answered by `pages`, keyed by URL or path, and
 * the URLs it requested. URLs that start with `hanging` are never answered.
 */
class Site {
	readonly requested: string[] = [];
	readonly provider: AniKoto;

	constructor(pages: Record<string, string>, hanging?: string) {
		const http = new HttpClient({
			retry: false,
			transport: {
				fetch: (url) => {
					this.requested.push(url);

					if (hanging && url.startsWith(hanging)) {
						return Promise.withResolvers<Response>().promise;
					}

					const page = pages[url] ?? pages[new URL(url).pathname];

					if (page === undefined) {
						return Promise.resolve(
							new Response("Not found", {
								status: 404,
							}),
						);
					}

					return Promise.resolve(new Response(page));
				},
			},
		});

		this.provider = new AniKoto(http, {
			listsLanguages: true,
			locale: "en",
		});
	}

	/** The pages of one player, naming `file` as episode 1's video. */
	static serving(player: string, file: string) {
		return {
			[`${player}/getSources?id=23417&platform=OTHER&st=other`]: JSON.stringify({
				sources: { file },
			}),
			[`${player}/s-2/1/sub`]: embedPage,
		};
	}

	/** Episode 1's subtitles and their scripts, when Vidstream-1 lists `first` and Vidstream-2 `later`. */
	static async subtitles(first: ListedTrack, later: ListedTrack) {
		const query = "id=23417&platform=OTHER&st=other";

		const { provider } = new Site({
			"/stream/s-2/1/sub": embedPage,
			"/videojs/stream/s-2/1/sub": embedPage,
			[`https://megaplay.buzz/stream/getSources?${query}`]: listingTrack("two", later),
			[`https://megaplay.buzz/videojs/stream/getSources?${query}`]: listingTrack("one", first),
		});

		const { videos } = await provider.resolveStream("anikoto:1", "sub");

		return videos.flatMap((video) => video.subtitles.map((track) => [track.url, track.script]));
	}

	/** Where episode 1's sub is served. */
	async addresses() {
		const { videos } = await this.provider.resolveStream("anikoto:1", "sub");

		return videos.map(({ url, mirrors }) => ({
			mirrors,
			url,
		}));
	}
}

describe("AniKoto audio", () => {
	test("hands sub and dub MegaPlay's playlist as it is, for Sora to choose the audio", async () => {
		const { provider } = new Site({
			"/stream/getSources": sources(undefined, undefined),
			"/stream/s-2/704348/dub": embedPage,
			"/stream/s-2/704348/sub": embedPage,
		});

		const [dubbed, subbed] = await Promise.all([
			provider.resolveStream("anikoto:704348", "dub"),
			provider.resolveStream("anikoto:704348", "sub"),
		]);

		expect(dubbed.videos.map((video) => video.url)).toEqual(["https://cdn.example/master.m3u8"]);
		expect(subbed.videos.map((video) => video.url)).toEqual(["https://cdn.example/master.m3u8"]);
	});
});

describe("AniKoto servers", () => {
	const players = {
		vidPlay: "https://vidtube.site/stream",
		vidstream1: "https://megaplay.buzz/videojs/stream",
		vidstream2: "https://megaplay.buzz/stream",
	};

	test("gives Vidstream-1's video, with the other servers' copies as mirrors", async () => {
		const site = new Site({
			...Site.serving(players.vidstream1, "https://one.example/show/master.m3u8"),
			...Site.serving(players.vidPlay, "https://play.example/show/master.m3u8"),
			...Site.serving(players.vidstream2, "https://two.example/show/master.m3u8"),
		});

		expect(await site.addresses()).toEqual([
			{
				mirrors: ["https://play.example/show/master.m3u8", "https://two.example/show/master.m3u8"],
				url: "https://one.example/show/master.m3u8",
			},
		]);
	});

	test("plays from the servers that are left when one is down", async () => {
		const site = new Site(Site.serving(players.vidstream2, "https://two.example/show/master.m3u8"));

		expect(await site.addresses()).toEqual([
			{
				mirrors: [],
				url: "https://two.example/show/master.m3u8",
			},
		]);
	});

	test("never takes another encode as a mirror", async () => {
		const site = new Site({
			...Site.serving(players.vidstream1, "https://one.example/show/master.m3u8"),
			...Site.serving(players.vidPlay, "https://play.example/other/master.m3u8"),
		});

		expect(await site.addresses()).toEqual([
			{
				mirrors: [],
				url: "https://one.example/show/master.m3u8",
			},
		]);
	});

	test("does not wait long for a server that hangs once another has answered", async () => {
		const site = new Site(
			Site.serving(players.vidPlay, "https://play.example/show/master.m3u8"),
			players.vidstream1,
		);

		const started = Date.now();

		expect(await site.addresses()).toEqual([
			{
				mirrors: [],
				url: "https://play.example/show/master.m3u8",
			},
		]);
		expect(Date.now() - started).toBeLessThan(3000);
	});
});

describe("AniKoto skip segments", () => {
	const errorPage = "<html><head><title>Error - MegaPlay</title></head></html>";

	test("reads the opening and ending, as for Frieren episode 3", async () => {
		const { provider } = new Site({
			"/stream/getSources": sources(
				{
					end: 89,
					start: 0,
				},
				{
					end: 1459,
					start: 1370,
				},
			),
			"/stream/s-2/107260/sub": embedPage,
		});

		expect(await skipSegments(provider, "anikoto:107260", "sub")).toEqual([
			{
				end: 89,
				kind: "opening",
				start: 0,
			},
			{
				end: 1459,
				kind: "ending",
				start: 1370,
			},
		]);
	});

	test("come with the stream, requesting only each server's embed and its file's sources", async () => {
		const { provider, requested } = new Site({
			"/stream/getSources": sources(undefined, undefined),
			"/stream/s-2/107260/dub": embedPage,
			"/videojs/stream/getSources": sources(undefined, undefined),
			"/videojs/stream/s-2/107260/dub": embedPage,
		});

		await skipSegments(provider, "anikoto:107260", "dub");

		expect(requested.toSorted()).toEqual([
			"https://megaplay.buzz/stream/getSources?id=23417&platform=OTHER&st=other",
			"https://megaplay.buzz/stream/s-2/107260/dub",
			"https://megaplay.buzz/videojs/stream/getSources?id=23417&platform=OTHER&st=other",
			"https://megaplay.buzz/videojs/stream/s-2/107260/dub",
			"https://vidtube.site/stream/getSources?id=23417&platform=OTHER&st=other",
			"https://vidtube.site/stream/s-2/107260/dub",
		]);
	});

	test("treats MegaPlay's 0–0 placeholder as no segment", async () => {
		const { provider } = new Site({
			"/stream/getSources": sources(
				{
					end: 0,
					start: 0,
				},
				{
					end: 0,
					start: 0,
				},
			),
			"/stream/s-2/1/sub": embedPage,
		});

		expect(await skipSegments(provider, "anikoto:1", "sub")).toEqual([]);
	});

	test("keeps a known span when the other is missing", async () => {
		const { provider } = new Site({
			"/stream/getSources": sources(undefined, {
				end: 1390,
				start: 1300,
			}),
			"/stream/s-2/1/sub": embedPage,
		});

		expect(await skipSegments(provider, "anikoto:1", "sub")).toEqual([
			{
				end: 1390,
				kind: "ending",
				start: 1300,
			},
		]);
	});

	test("drops a span that ends before it starts", async () => {
		const { provider } = new Site({
			"/stream/getSources": sources(
				{
					end: 10,
					start: 90,
				},
				undefined,
			),
			"/stream/s-2/1/sub": embedPage,
		});

		expect(await skipSegments(provider, "anikoto:1", "sub")).toEqual([]);
	});

	test("orders spans by start time", async () => {
		// A cold open can put the opening after an early ending card.
		const { provider } = new Site({
			"/stream/getSources": sources(
				{
					end: 390,
					start: 300,
				},
				{
					end: 40,
					start: 10,
				},
			),
			"/stream/s-2/1/sub": embedPage,
		});

		const segments = await skipSegments(provider, "anikoto:1", "sub");

		expect(segments.map((segment) => segment.kind)).toEqual(["ending", "opening"]);
	});

	test("fails when MegaPlay has no source in that language", async () => {
		const { provider } = new Site({
			"/stream/s-2/1/dub": errorPage,
			"/videojs/stream/s-2/1/dub": errorPage,
		});

		await expect(provider.resolveStream("anikoto:1", "dub")).rejects.toThrow(
			"MegaPlay has no dub source",
		);
	});

	test("drops a malformed span without failing the stream", async () => {
		const { provider } = new Site({
			"/stream/getSources": sources(
				{
					end: 90,
					start: -5,
				},
				{
					end: 1390,
					start: 1300,
				},
			),
			"/stream/s-2/1/sub": embedPage,
		});

		expect(await skipSegments(provider, "anikoto:1", "sub")).toEqual([
			{
				end: 1390,
				kind: "ending",
				start: 1300,
			},
		]);
	});
});

describe("AniKoto subtitles", () => {
	test("pairs a styled track's script with the WebVTT copy MegaPlay also lists, as for Death Note episode 1, past entries that are no URL", async () => {
		const folder = "https://cdn.example.com/anime/a/b";

		const { provider } = new Site({
			"/stream/getSources": JSON.stringify({
				sources: {
					file: "https://cdn.example.com/master.m3u8",
				},
				tracks: [
					{
						file: `${folder}/subtitles/track_0_eng.ass`,
						fonts: [`${folder}/fonts/Gandhi Sans.ttf`, "fonts/Cabin.ttf"],
						kind: "captions",
						label: "English (English Dialogue [Redc4t])",
						styled: true,
					},
					{
						file: `${folder}/subtitles/track_0_eng.vtt`,
						kind: "captions",
						label: "English (English Dialogue [Redc4t])",
					},
					{
						file: `${folder}/subtitles/track_1_ita.vtt`,
						kind: "captions",
						label: "Italian",
					},
					{
						file: `${folder}/thumbnails.vtt`,
						kind: "thumbnails",
					},
					{
						file: "thumbnails/sprite.vtt",
						kind: "thumbnails",
					},
				],
			}),
			"/stream/s-2/1/sub": embedPage,
		});

		const { videos } = await provider.resolveStream("anikoto:1", "sub");

		expect(
			videos[0]?.subtitles.map(({ script, url }) => ({
				script,
				url,
			})),
		).toEqual([
			{
				script: {
					fonts: [`${folder}/fonts/Gandhi Sans.ttf`],
					url: `${folder}/subtitles/track_0_eng.ass`,
				},
				url: `${folder}/subtitles/track_0_eng.vtt`,
			},
			{
				script: undefined,
				url: `${folder}/subtitles/track_1_ita.vtt`,
			},
		]);
	});

	describe("when only a later server names the script", () => {
		const script = {
			file: "https://two.example/show/subtitles/track_0_eng.ass",
			fonts: ["https://two.example/show/fonts/Cabin.ttf"],
			kind: "captions",
			label: "English",
		};

		const plain = {
			file: "https://one.example/show/subtitles/track_0_eng.vtt",
			kind: "captions",
			label: "English",
		};

		test("adds it to the first server's copy of the file", async () => {
			expect(await Site.subtitles(plain, script)).toEqual([
				[
					"https://one.example/show/subtitles/track_0_eng.vtt",
					{
						fonts: script.fonts,
						url: script.file,
					},
				],
			]);
		});

		test("leaves another file plain", async () => {
			const other = {
				...plain,
				file: "https://one.example/show/subtitles/track_1_eng.vtt",
			};

			expect(await Site.subtitles(other, script)).toEqual([[other.file, undefined]]);
		});

		test("keeps a script the first server names itself", async () => {
			const own = {
				...script,
				file: "https://one.example/show/subtitles/track_0_eng.ass",
				fonts: [],
			};

			expect(await Site.subtitles(own, script)).toEqual([
				[
					"https://one.example/show/subtitles/track_0_eng.vtt",
					{
						fonts: [],
						url: own.file,
					},
				],
			]);
		});
	});
});

const seriesResponse = seriesResponseOf([56, 57, 58]);

describe("AniKoto.listEpisodes", () => {
	test("marks the episodes AniKoto's episode list tags as filler, as in Naruto: Shippuden", async () => {
		const { provider } = new Site({
			"/ajax/episode/list/1498": listing({
				56: {
					className: "  ",
				},
				57: {
					className: " filler ",
				},
				58: {
					className: "active filler",
				},
			}),
			"/series/1498": seriesResponse,
		});

		const units = await provider.listEpisodes("1498");

		expect(units.map((unit) => [unit.number, unit.isFiller])).toEqual([
			[56, false],
			[57, true],
			[58, true],
		]);
	});

	test("keeps the episode IDs stored lists hold, which resolveStream takes", async () => {
		const { provider } = new Site({
			"/series/1498": seriesResponse,
		});

		const units = await provider.listEpisodes("1498");

		expect(units.map((unit) => unit.id)).toEqual(["anikoto:7936", "anikoto:7937", "anikoto:7938"]);
	});

	test("lists the episodes without filler flags when the episode list cannot be read", async () => {
		const { provider } = new Site({
			"/series/1498": seriesResponse,
		});

		const units = await provider.listEpisodes("1498");

		expect(units.map((unit) => [unit.number, unit.isFiller])).toEqual([
			[56, null],
			[57, null],
			[58, null],
		]);
	});

	test("dates each episode by when AniKoto added it, as for Black Clover Season 2 episode 9", async () => {
		const { provider } = new Site({
			"/ajax/episode/list/1498": listing({
				56: {
					timestamp: "1795273607",
				},
				57: {
					timestamp: "1795297591",
				},
				58: {
					timestamp: "",
				},
			}),
			"/series/1498": seriesResponse,
		});

		const units = await provider.listEpisodes("1498");

		expect(units.map((unit) => [unit.number, unit.addedAt?.toISOString() ?? null])).toEqual([
			[56, "2026-11-21T15:06:47.000Z"],
			[57, "2026-11-21T21:46:31.000Z"],
			[58, null],
		]);
	});

	test("leaves filler unknown rather than false when the episode list has no episodes", async () => {
		const { provider } = new Site({
			"/ajax/episode/list/1498": listing({}),
			"/series/1498": seriesResponse,
		});

		const units = await provider.listEpisodes("1498");

		expect(units.every((unit) => unit.isFiller === null)).toBe(true);
	});
});

describe("AniKoto.listEpisodes languages", () => {
	test("adds dubs the API leaves out, as in Banished from the Hero's Party episodes 1–3", async () => {
		const { provider } = new Site({
			"/ajax/episode/list/6752": listing({
				1: {
					className: "active",
					dub: "1",
				},
				2: {
					dub: "1",
				},
				3: {
					dub: "1",
				},
				4: {
					dub: "1",
				},
			}),
			"/series/6752": seriesResponseOf([1, 2, 3, 4], (number) => {
				if (number < 4) {
					return ["sub"];
				}

				return ["sub", "dub"];
			}),
		});

		const units = await provider.listEpisodes("6752");

		expect(units.map((unit) => [unit.number, unit.languages])).toEqual([
			[1, ["sub", "dub"]],
			[2, ["sub", "dub"]],
			[3, ["sub", "dub"]],
			[4, ["sub", "dub"]],
		]);
	});

	test("lists no dub when neither the API nor the episode list has one", async () => {
		const { provider } = new Site({
			"/ajax/episode/list/1498": listing({
				56: {},
				57: {},
				58: {},
			}),
			"/series/1498": seriesResponse,
		});

		const units = await provider.listEpisodes("1498");

		expect(units.every((unit) => unit.languages?.join(",") === "sub")).toBe(true);
	});

	test("keeps a language the API has an embed for when the episode list does not flag it", async () => {
		const { provider } = new Site({
			"/ajax/episode/list/1498": listing({
				56: {
					dub: "0",
				},
			}),
			"/series/1498": seriesResponseOf([56], () => ["sub", "dub"]),
		});

		const [unit] = await provider.listEpisodes("1498");

		expect(unit?.languages).toEqual(["sub", "dub"]);
	});

	test("lists a dub-only episode without a sub", async () => {
		const { provider } = new Site({
			"/ajax/episode/list/1498": listing({
				56: {
					dub: "1",
					sub: "0",
				},
			}),
			"/series/1498": seriesResponseOf([56], () => ["dub"]),
		});

		const [unit] = await provider.listEpisodes("1498");

		expect(unit?.languages).toEqual(["dub"]);
	});

	test("keeps the API's languages when the episode list cannot be read", async () => {
		const { provider } = new Site({
			"/series/6752": seriesResponseOf([1, 4], (number) => {
				if (number < 4) {
					return ["sub"];
				}

				return ["sub", "dub"];
			}),
		});

		const units = await provider.listEpisodes("6752");

		expect(units.map((unit) => [unit.number, unit.languages])).toEqual([
			[1, ["sub"]],
			[4, ["sub", "dub"]],
		]);
	});

	test("keeps the API's languages, and leaves filler unknown, for an episode the list leaves out", async () => {
		const { provider } = new Site({
			"/ajax/episode/list/1498": listing({
				56: {
					className: "filler",
					dub: "1",
				},
			}),
			"/series/1498": seriesResponseOf([56, 57]),
		});

		const units = await provider.listEpisodes("1498");

		expect(units.map((unit) => [unit.number, unit.languages, unit.isFiller])).toEqual([
			[56, ["sub", "dub"], true],
			[57, ["sub"], null],
		]);
	});
});
