import { beforeEach, describe, expect, test } from "bun:test";

import { day, hour, minute } from "@sora/shared";
import { and, eq } from "drizzle-orm";

import { db } from "../../database/client";
import { seriesState } from "../../database/schema/library";
import { dubTranscription } from "../../database/schema/playback";
import { backlog } from "./backlog";
import type { DueEpisode } from "./backlog";
import { DubCatalogue } from "./backlog.fixture";

/** What the backlog stored of listening to one episode. */
class Transcription {
	readonly #episode: DueEpisode;

	constructor(episode: DueEpisode) {
		this.#episode = episode;
	}

	/** Moves the last attempt back to `attemptedAt`, as time passing would. */
	async attempted(attemptedAt: Date) {
		await db
			.update(dubTranscription)
			.set({
				attemptedAt,
			})
			.where(this.#stored());
	}

	async failures() {
		const [row] = await db
			.select({
				failures: dubTranscription.failures,
			})
			.from(dubTranscription)
			.where(this.#stored());

		return row?.failures;
	}

	#stored() {
		return and(
			eq(dubTranscription.seriesId, this.#episode.seriesId),
			eq(dubTranscription.episode, this.#episode.episode),
		);
	}
}

describe("backlog.next", () => {
	const catalogue = new DubCatalogue([
		{
			anilistId: -9001,
			dubs: [
				{
					episode: 1,
				},
				{
					episode: 2,
				},
				{
					episode: 3,
				},
			],
			id: "played",
			popularity: 100,
		},
		{
			anilistId: -9002,
			dubs: [
				{
					episode: 1,
				},
				{
					episode: 2,
				},
			],
			id: "listed",
			popularity: 1,
		},
		{
			anilistId: -9003,
			dubs: [
				{
					episode: 1,
					releasedAt: new Date(Date.now() - 2 * day),
				},
				{
					episode: 2,
				},
			],
			id: "new",
			popularity: 1000,
		},
		{
			anilistId: -9004,
			dubs: [
				{
					episode: 1,
				},
			],
			id: "popular",
			popularity: 500,
		},
	]);

	beforeEach(async () => {
		await catalogue.store();
		await DubCatalogue.play({
			episode: 2,
			seriesId: "played",
			userId: "dub-viewer",
			watchedAt: new Date(Date.now() - hour),
		});
		await db.insert(seriesState).values({
			addedAt: new Date(Date.now() - day),
			seriesId: "listed",
			status: "plan_to_watch",
			statusChangedAt: new Date(Date.now() - day),
			userId: "planner",
		});
	});

	test("goes from the played series, to the watchlist, to new dubs, to the most popular", async () => {
		expect(await catalogue.listenToAll()).toEqual([
			"played 2",
			"played 3",
			"listed 1",
			"listed 2",
			"new 1",
			"new 2",
			"popular 1",
			"played 1",
		]);
	});

	test("only picks the played series while someone streams", async () => {
		await DubCatalogue.play({
			audio: "sub",
			episode: 1,
			seriesId: "popular",
			userId: "sub-viewer",
			watchedAt: new Date(Date.now() - minute),
		});

		expect(await backlog.streaming()).toBe(true);
		expect(await catalogue.listenToAll()).toEqual(["played 2", "played 3"]);
	});

	test("does not count a stream that stopped minutes ago", async () => {
		await DubCatalogue.play({
			audio: "sub",
			episode: 1,
			seriesId: "popular",
			userId: "sub-viewer",
			watchedAt: new Date(Date.now() - 5 * minute),
		});

		expect(await backlog.streaming()).toBe(false);
	});

	test("puts a series played in dub first, but not one played in sub", async () => {
		const earlier = new Date(Date.now() - 10 * minute);

		await DubCatalogue.play({
			audio: "sub",
			episode: 1,
			seriesId: "listed",
			userId: "sub-viewer",
			watchedAt: earlier,
		});
		await DubCatalogue.play({
			audio: "dub",
			episode: 1,
			seriesId: "popular",
			userId: "other-dub-viewer",
			watchedAt: earlier,
		});

		const heard = await catalogue.listenToAll();

		expect(heard.slice(0, 4)).toEqual(["popular 1", "played 2", "played 3", "listed 1"]);
	});
});

describe("backlog retries", () => {
	const episode = {
		episode: 1,
		played: false,
		seriesId: "failing",
	};

	const transcription = new Transcription(episode);

	beforeEach(async () => {
		await new DubCatalogue([
			{
				anilistId: -9101,
				dubs: [
					{
						episode: 1,
					},
				],
				id: "failing",
				popularity: 1,
			},
		]).store();
	});

	test("tries a failed episode again a day later, then twice as long after each failure", async () => {
		await backlog.record(episode, "failed");

		expect(await backlog.next()).toBeNull();

		await transcription.attempted(new Date(Date.now() - day - hour));

		expect(await backlog.next()).toEqual(episode);

		await backlog.record(episode, "failed");
		await transcription.attempted(new Date(Date.now() - day - hour));

		expect(await backlog.next()).toBeNull();

		await transcription.attempted(new Date(Date.now() - 2 * day - hour));

		expect(await backlog.next()).toEqual(episode);
	});

	test("waits at most a month after many failures", async () => {
		await db.insert(dubTranscription).values({
			attemptedAt: new Date(Date.now() - 29 * day),
			episode: 1,
			failures: 12,
			outcome: "failed",
			seriesId: "failing",
		});

		expect(await backlog.next()).toBeNull();

		await transcription.attempted(new Date(Date.now() - 31 * day));

		expect(await backlog.next()).toEqual(episode);
	});

	test("counts failures in a row, and starts over once it is heard", async () => {
		await backlog.record(episode, "failed");
		await backlog.record(episode, "failed");

		expect(await transcription.failures()).toBe(2);

		await backlog.record(episode, "unmatched");

		expect(await transcription.failures()).toBe(0);
	});

	test.each(["retimed", "unmatched"] as const)(
		"never picks an episode %s again",
		async (outcome) => {
			await backlog.record(episode, outcome);
			await transcription.attempted(new Date(Date.now() - 365 * day));

			expect(await backlog.next()).toBeNull();
		},
	);

	test.each(["retimed", "unmatched"] as const)(
		"picks an episode %s again once playback finds its encodes changed",
		async (outcome) => {
			await backlog.record(episode, outcome);
			await backlog.forget(episode);

			expect(await backlog.next()).toEqual(episode);
		},
	);

	test("keeps a failed episode waiting when playback finds its encodes changed", async () => {
		await backlog.record(episode, "failed");
		await backlog.forget(episode);

		expect(await backlog.next()).toBeNull();
		expect(await transcription.failures()).toBe(1);
	});
});
