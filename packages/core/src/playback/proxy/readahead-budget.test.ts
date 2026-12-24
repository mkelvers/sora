import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test";

import { attempt, minute, sequence } from "@sora/shared";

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
	/** How many downloads delivered their segment. */
	finished = 0;
	/** Bytes of the segments hosts are sending right now, and the most there have been. */
	inTransit = 0;
	mostInTransit = 0;
	/** Hosts answer at once with the size, and deliver the segment once this is done. */
	hosts = Promise.resolve();
	/** Which download fails, counting from one. */
	failing = 0;

	constructor(segmentMegabytes: number) {
		this.#bytes = new Uint8Array(segmentMegabytes * megabyte);

		spyOn(Download.prototype, "segment").mockImplementation(async (signal, announced) => {
			this.downloads += 1;
			const fails = this.downloads === this.failing;
			const bytes = this.#bytes;
			const cancelled = Promise.withResolvers<never>();
			await Bun.sleep(0);

			this.inTransit += bytes.byteLength;
			signal?.addEventListener("abort", () => {
				cancelled.reject(new StreamUpstreamError("Cancelled", null));
			});
			announced?.(bytes.byteLength);
			this.mostInTransit = Math.max(this.mostInTransit, this.inTransit);

			const { error } = await attempt(Promise.race([cancelled.promise, this.hosts]));
			this.inTransit -= bytes.byteLength;

			if (error) {
				throw error;
			}

			if (fails) {
				throw new StreamUpstreamError("The host is down", 503);
			}

			this.finished += 1;

			return {
				bytes,
				contentType: null,
			};
		});
	}

	resize(segmentMegabytes: number) {
		this.#bytes = new Uint8Array(segmentMegabytes * megabyte);
	}

	open(name: string, host = "cdn") {
		const targets = Array.from({ length: 130 }, (_, index): StreamTarget => ({
			accountId: "account",
			expiresAt: 0,
			headers: {},
			kind: "segment",
			mirrors: [],
			url: `http://${host}.example.com/${name}/${index}.ts`,
		}));

		this.#readahead.remember(targets);

		return targets;
	}

	async warm(targets: StreamTarget[]) {
		this.#readahead.warm(targets);
		await Playback.settle();
	}

	/** Plays the videos side by side, one segment of each at a time. */
	async play(videos: StreamTarget[][], from: number, to: number) {
		const indexes = Array.from({ length: to - from }, (_, offset) => from + offset);
		const targets = indexes.flatMap((index) => videos.flatMap((video) => video[index] ?? []));

		await sequence.all(targets, async (target) => {
			await this.#readahead.read(target);
			await Playback.settle();
		});
	}

	/** Waits until hosts have answered and what they sent has led to nothing more. */
	static async settle() {
		await sequence.all(Array.from({ length: 6 }), () => Bun.sleep(0));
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

test("cancels what is furthest ahead when segments turn out too large to hold", async () => {
	const playback = new Playback(20);
	const { promise, resolve } = Promise.withResolvers<undefined>();
	playback.hosts = promise;

	const video = [playback.open("large")];
	const playing = playback.play(video, 0, 1);
	await Playback.settle();

	expect(playback.downloads).toBe(33);
	expect(playback.inTransit).toBe(12 * 20 * megabyte);

	resolve(undefined);
	await playing;

	// The segment that was read makes room for one that was cancelled.
	expect(playback.finished).toBe(13);

	await playback.play(video, 1, 130);

	// The 21 cancelled ones were asked for again only once there was room.
	expect(playback.downloads).toBe(130 + 21);
	expect(playback.finished).toBe(130);
});

test("stays near the budget when a video's segments suddenly grow", async () => {
	const playback = new Playback(0.5);
	const videos = [playback.open("first"), playback.open("second"), playback.open("third")];
	await playback.play(videos, 0, 30);

	playback.resize(25);
	const { promise, resolve } = Promise.withResolvers<undefined>();
	playback.hosts = promise;
	const playing = playback.play(videos, 30, 40);
	await Playback.settle();
	resolve(undefined);
	await playing;

	expect(playback.mostInTransit).toBeLessThanOrEqual(budget + 3 * 25 * megabyte);
	expect(await playback.bytesInMemory(videos)).toBeLessThanOrEqual(budget + 3 * 25 * megabyte);
});

test("loads at most 32 segments ahead from one host, however many are watching", async () => {
	const playback = new Playback(1);
	const { promise, resolve } = Promise.withResolvers<undefined>();
	playback.hosts = promise;

	const videos = ["first", "second", "third", "fourth"].map((name) => playback.open(name));
	const playing = videos.map((video) => playback.play([video], 0, 1));
	await Playback.settle();
	const together = playback.downloads;

	const elsewhere = playback.play([playback.open("fifth", "other")], 0, 1);
	await Playback.settle();
	const withAnotherHost = playback.downloads;

	resolve(undefined);
	await Promise.all([...playing, elsewhere]);

	expect(together).toBe(4 + 32);
	expect(withAnotherHost).toBe(together + 33);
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
	playback.finished = 0;

	const watched = [playback.open("new")];
	await playback.play(watched, 0, 1);
	expect(playback.finished).toBeLessThan(33);

	setSystemTime(new Date(Date.now() + minute));
	await playback.play(watched, 1, 2);
	expect(playback.finished).toBe(34);
});
