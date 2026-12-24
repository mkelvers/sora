import { expect, test } from "bun:test";

import { SoraClient } from "@sora/sdk";

import { resolveEpisode } from "./playback.server";

const address = {
	episode: 4,
	seriesId: "series-1",
};

/** A Sora client for one episode whose playback answers, in turn, what a test queued. */
class Fixture {
	readonly #playback: (() => Response)[] = [];
	#episodes: () => Response;

	requests = 0;
	exclusions: (string | null)[] = [];

	readonly sora = new SoraClient({
		baseUrl: "https://sora.test",
		fetch: (input) => {
			const { pathname, searchParams } = new URL(String(input));

			switch (pathname) {
				case "/v1/series/series-1/episodes/4/playback": {
					this.requests += 1;
					this.exclusions.push(searchParams.get("exclude_providers"));

					const answer = this.#playback.shift();

					if (!answer) {
						throw new Error("No playback answer queued");
					}

					return Promise.resolve(answer());
				}

				case "/v1/series/series-1/episodes": {
					return Promise.resolve(this.#episodes());
				}

				default: {
					throw new Error("Unexpected fixture route");
				}
			}
		},
	});

	constructor() {
		this.#episodes = () =>
			Response.json({
				meta: {
					limit: 3,
					next: null,
					offset: 0,
					previous: null,
					series_id: address.seriesId,
					total: 3,
				},
				results: [2, 4, 7].map((number) => ({
					air_date: null,
					aired_at: null,
					audio: [],
					filler: false,
					number,
					overview: null,
					runtime_minutes: null,
					still_url: null,
					title: null,
				})),
			});
	}

	fail(status: number, code: string) {
		this.#playback.push(() =>
			Response.json(
				{
					code,
					detail: "Internal provider details",
				},
				{
					status,
				},
			),
		);

		return this;
	}

	dropConnection() {
		this.#playback.push(() => {
			throw new TypeError("fetch failed");
		});

		return this;
	}

	failEpisodes(status: number, code: string) {
		this.#episodes = () =>
			Response.json(
				{
					code,
					detail: "Internal provider details",
				},
				{
					status,
				},
			);

		return this;
	}

	resolve(results: unknown[]) {
		this.#playback.push(() =>
			Response.json({
				meta: {
					episode: address.episode,
					expires_at: "2030-01-01T00:00:00Z",
					next: null,
					next_episode: null,
					previous: "/v1/series/series-1/episodes/2/playback",
					previous_episode: 2,
					series_id: address.seriesId,
				},
				results,
			}),
		);

		return this;
	}
}

const media = {
	audio: "sub",
	hardsub: false,
	label: "Sub",
	locale: "en",
	provider: "fixture",
	skip_segments: [],
	sources: [
		{
			format: "mp4",
			quality: "auto",
			url: "https://sora.test/v1/streams/video",
		},
	],
	subtitles: [
		{
			default: true,
			format: "vtt",
			generated: false,
			kind: "dialogue",
			label: "English",
			language: "en",
			script: null,
			url: "https://sora.test/v1/streams/subtitle",
		},
	],
};

test("keeps catalog episode links when no provider lists the episode", async () => {
	const { sora } = new Fixture().fail(404, "EPISODE_NOT_FOUND");

	expect(await resolveEpisode(sora, address)).toEqual({
		next: 7,
		previous: 2,
		status: "unavailable",
	});
});

test("keeps catalog episode links when the playback connection drops", async () => {
	const { sora } = new Fixture().dropConnection();

	expect(await resolveEpisode(sora, address)).toEqual({
		next: 7,
		previous: 2,
		status: "temporary",
	});
});

test.each([
	{
		code: "TOO_MANY_REQUESTS",
		status: 429,
	},
	{
		code: "UPSTREAM_UNAVAILABLE",
		status: 503,
	},
])("treats playback answering $status as temporary", async ({ code, status }) => {
	const { sora } = new Fixture().fail(status, code);

	expect(await resolveEpisode(sora, address)).toEqual({
		next: 7,
		previous: 2,
		status: "temporary",
	});
});

test("keeps provider failure retryable when the catalog also fails", async () => {
	const { sora } = new Fixture()
		.fail(502, "PLAYBACK_UNAVAILABLE")
		.failEpisodes(503, "UPSTREAM_UNAVAILABLE");

	expect(await resolveEpisode(sora, address)).toEqual({
		next: null,
		previous: null,
		status: "temporary",
	});
});

test("keeps unexpected HTTP errors distinct without returning their details", async () => {
	const { sora } = new Fixture().fail(403, "FORBIDDEN");

	expect(await resolveEpisode(sora, address)).toEqual({
		next: 7,
		previous: 2,
		status: "failed",
	});
});

test("resolves fresh media and uses playback metadata on retry", async () => {
	const fixture = new Fixture().fail(503, "UPSTREAM_UNAVAILABLE").resolve([media]);
	const { sora } = fixture;

	const first = await resolveEpisode(sora, address);
	expect(first.status).toBe("temporary");
	expect(await resolveEpisode(sora, address)).toEqual({
		media: [
			{
				audio: "sub",
				label: "Sub",
				provider: "fixture",
				skip_segments: [],
				sources: [
					{
						format: "mp4",
						quality: "auto",
						url: "/api/stream/video",
					},
				],
				subtitles: [
					{
						default: true,
						format: "vtt",
						generated: false,
						kind: "dialogue",
						label: "English",
						language: "en",
						script: null,
						url: "/api/stream/subtitle",
					},
				],
			},
		],
		next: null,
		previous: 2,
		status: "ready",
	});
	expect(fixture.requests).toBe(2);
});

test("asks for another provider and keeps its identity with the replacement stream", async () => {
	const fixture = new Fixture().resolve([
		{
			...media,
			provider: "replacement",
		},
	]);

	const playback = await resolveEpisode(fixture.sora, {
		...address,
		excludeProviders: ["first", "second"],
	});

	expect(fixture.exclusions).toEqual(["first,second"]);
	expect(playback).toMatchObject({
		media: [
			{
				provider: "replacement",
				sources: [{ url: "/api/stream/video" }],
			},
		],
		status: "ready",
	});
});

test("serves a track's ASS script and its font list through the web app too", async () => {
	const { sora } = new Fixture().resolve([
		{
			...media,
			subtitles: [
				{
					...media.subtitles[0],
					script: {
						fonts: "https://sora.test/v1/streams/fonts",
						url: "https://sora.test/v1/streams/script",
					},
				},
			],
		},
	]);

	expect(await resolveEpisode(sora, address)).toMatchObject({
		media: [
			{
				subtitles: [
					{
						script: {
							fonts: "/api/stream/fonts",
							url: "/api/stream/script",
						},
						url: "/api/stream/subtitle",
					},
				],
			},
		],
		status: "ready",
	});
});

test("keeps navigation when a successful response has no playable sources", async () => {
	const { sora } = new Fixture().resolve([
		{
			...media,
			sources: [],
		},
	]);

	expect(await resolveEpisode(sora, address)).toEqual({
		next: null,
		previous: 2,
		status: "unavailable",
	});
});
