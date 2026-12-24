import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test";

import { minute, sequence } from "@sora/shared";

import { Download } from "./download";
import { Readahead } from "./readahead";
import type { StreamTarget } from "./token";

const megabyte = 1024 * 1024;
const budget = 256 * megabyte;

class Playback {
	readonly #readahead = new Readahead();
	#bytes: Uint8Array<ArrayBuffer>;
	downloads = 0;
	/** Downloads finish once this does. */
	hosts = Promise.resolve();

	constructor(segmentMegabytes: number) {
		this.#bytes = new Uint8Array(segmentMegabytes * megabyte);

		spyOn(Download.prototype, "segment").mockImplementation(async () => {
			this.downloads += 1;
			await this.hosts;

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

		// Without a playlist nothing loads ahead, and what is gone from memory comes back empty.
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

test("keeps downloads in progress within the budget when viewers start together", async () => {
	const playback = new Playback(8);
	const { promise, resolve } = Promise.withResolvers<undefined>();
	playback.hosts = promise;

	const videos = ["first", "second", "third", "fourth"].map((name) => playback.open(name));
	const playing = videos.map((video) => playback.play([video], 0, 1));

	// The four segments being watched come on top of what is loaded ahead.
	const loadingAhead = (playback.downloads - videos.length) * 8 * megabyte;

	resolve(undefined);
	await Promise.all(playing);

	expect(loadingAhead).toBeLessThanOrEqual(budget);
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
