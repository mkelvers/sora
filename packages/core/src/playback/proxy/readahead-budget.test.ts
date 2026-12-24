import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test";

import { minute, sequence } from "@sora/shared";

import { Download } from "./download";
import { Readahead } from "./readahead";
import type { StreamTarget } from "./token";
import { StreamUpstreamError } from "./upstream-error";

const megabyte = 1024 * 1024;
const budget = 256 * megabyte;

class Playback {
	readonly #readahead = new Readahead();
	#bytes: Uint8Array<ArrayBuffer>;
	downloads = 0;
	/** Downloads finish once this does. */
	hosts = Promise.resolve();
	/** Which download fails, counting from one. */
	failing = 0;

	constructor(segmentMegabytes: number) {
		this.#bytes = new Uint8Array(segmentMegabytes * megabyte);

		spyOn(Download.prototype, "segment").mockImplementation(async () => {
			this.downloads += 1;
			const fails = this.downloads === this.failing;
			await this.hosts;

			if (fails) {
				throw new StreamUpstreamError("The host is down", 503);
			}

			return {
				bytes: this.#bytes,
				contentType: null,
			};
		});
	}

	resize(segmentMegabytes: number) {
		this.#bytes = new Uint8Array(segmentMegabytes * megabyte);
	}

	open(name: string) {
		const targets = Array.from({ length: 130 }, (_, index): StreamTarget => ({
			accountId: "account",
			expiresAt: 0,
			headers: {},
			kind: "segment",
			mirrors: [],
			url: `http://cdn.example.com/${name}/${index}.ts`,
		}));

		this.#readahead.remember(targets);

		return targets;
	}

	async warm(targets: StreamTarget[]) {
		this.#readahead.warm(targets);
		await Bun.sleep(0);
	}

	/** Plays the videos side by side, one segment of each at a time. */
	async play(videos: StreamTarget[][], from: number, to: number) {
		const indexes = Array.from({ length: to - from }, (_, offset) => from + offset);
		const targets = indexes.flatMap((index) => videos.flatMap((video) => video[index] ?? []));

		await sequence.all(targets, async (target) => {
			await this.#readahead.read(target);
			await Bun.sleep(0);
		});
	}

	async bytesInMemory(videos: StreamTarget[][]) {
		const targets = videos.flat();
		setSystemTime(new Date(Date.now() + minute));

		// With no viewers or playlists nothing loads ahead, and what is gone comes back empty.
		for (const target of targets) {
			this.#readahead.remember([target]);
		}

		this.resize(0);
		const segments = await Promise.all(targets.map((target) => this.#readahead.read(target)));

		return segments.reduce((total, { bytes }) => total + bytes.byteLength, 0);
	}
}

afterEach(() => {
	mock.restore();
	setSystemTime();
});

test("loads the next 32 segments after the cache filled with played ones", async () => {
	const playback = new Playback(2.5);
	await playback.play([playback.open("played")], 0, 130);
	playback.downloads = 0;

	await playback.play([playback.open("new")], 0, 1);

	expect(playback.downloads).toBe(33);
});

test("downloads nothing twice while three viewers play with a full cache", async () => {
	const playback = new Playback(2.5);
	await playback.play([playback.open("played")], 0, 130);
	playback.downloads = 0;

	const videos = [playback.open("first"), playback.open("second"), playback.open("third")];
	await playback.play(videos, 0, 130);

	expect(playback.downloads).toBe(3 * 130);
	expect(await playback.bytesInMemory(videos)).toBeLessThanOrEqual(budget);
});

test("downloads nothing twice when the segments ahead take up the whole budget", async () => {
	const playback = new Playback(8);
	await playback.play([playback.open("large")], 0, 130);

	expect(playback.downloads).toBe(130);
});

test("keeps downloads in progress within the budget before segment sizes are known", async () => {
	const playback = new Playback(20);
	const { promise, resolve } = Promise.withResolvers<undefined>();
	playback.hosts = promise;

	const videos = ["first", "second", "third", "fourth"].map((name) => playback.open(name));
	const playing = videos.map((video) => playback.play([video], 0, 1));

	// The four segments being watched come on top of what is loaded ahead.
	const loadingAhead = (playback.downloads - videos.length) * 20 * megabyte;

	resolve(undefined);
	await Promise.all(playing);

	expect(loadingAhead).toBeLessThanOrEqual(budget);
});

test("shares the room evenly with a viewer who joins when it is full", async () => {
	const playback = new Playback(2.5);
	const early = [playback.open("first"), playback.open("second"), playback.open("third")];
	await playback.play(early, 0, 10);

	const late = playback.open("late");
	await playback.play([...early, late], 10, 50);

	const evenShare = budget / 4;
	const held = await playback.bytesInMemory([late.slice(50)]);
	expect(held).toBeGreaterThan(0.8 * evenShare);
	expect(held).toBeLessThan(1.2 * evenShare);
});

test("downloads nothing twice while two viewers are at different points of one episode", async () => {
	const playback = new Playback(2.5);
	await playback.play([playback.open("played")], 0, 130);
	playback.downloads = 0;

	const episode = playback.open("episode");
	await playback.play([episode.slice(0, 40), episode.slice(90)], 0, 40);

	// The first viewer has read 40 and has 32 ahead; the second has read the last 40.
	expect(playback.downloads).toBe(40 + 32 + 40);
});

test("asks for a failing segment once per read", async () => {
	const playback = new Playback(1);
	const targets = playback.open("failing");

	// The first download is the segment being read, so this is the one right after it.
	playback.failing = 2;
	await playback.play([targets], 0, 1);
	expect(playback.downloads).toBe(33);

	// Reading it asks again, and one more is loaded ahead.
	await playback.play([targets], 1, 2);
	expect(playback.downloads).toBe(35);
});

test("does not judge a video's segments by its tiny init section", async () => {
	const playback = new Playback(2.5);
	await playback.play([playback.open("first"), playback.open("second")], 0, 10);
	const neededByOthers = 2 * 32 * 2.5 * megabyte;

	const large = playback.open("large");
	playback.resize(0);
	await playback.warm(large.slice(0, 1));

	playback.resize(8);
	playback.downloads = 0;
	await playback.play([large], 0, 1);

	expect(neededByOthers + playback.downloads * 8 * megabyte).toBeLessThanOrEqual(budget);
});

test("stays near the budget when several viewers play very large segments", async () => {
	const playback = new Playback(20);
	const videos = [playback.open("first"), playback.open("second"), playback.open("third")];
	await playback.play(videos, 0, 40);

	expect(await playback.bytesInMemory(videos)).toBeLessThanOrEqual(budget + 3 * 20 * megabyte);
});

test("makes room by dropping segments loaded for viewers who left", async () => {
	const playback = new Playback(2.5);
	setSystemTime(new Date("2026-01-01T00:00:00Z"));

	const left = [playback.open("first"), playback.open("second"), playback.open("third")];
	await playback.play(left, 0, 2);
	playback.downloads = 0;

	const watched = [playback.open("new")];
	await playback.play(watched, 0, 1);
	expect(playback.downloads).toBeLessThan(33);

	setSystemTime(new Date(Date.now() + minute));
	await playback.play(watched, 1, 2);
	expect(playback.downloads).toBe(34);
});
