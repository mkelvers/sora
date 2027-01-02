import { expect, test } from "bun:test";

import { PlaybackSync } from "./playback-sync";

class FakeVideo extends EventTarget {
	readonly player = { paused: false };
	readonly #playback = new PlaybackSync(this.player);
	#stop?: () => void;
	paused = true;
	seeking = false;
	plays = 0;
	refusal?: string;

	play = () => {
		this.plays += 1;

		if (this.refusal) {
			return Promise.reject(new DOMException("Refused", this.refusal));
		}

		this.paused = false;

		return Promise.resolve();
	};

	pause = () => {
		this.paused = true;
	};

	async follow() {
		this.#stop?.();
		this.#stop = this.#playback.follow(this);
		await Bun.sleep(0);
	}

	async seeked() {
		this.seeking = false;
		this.dispatchEvent(new Event("seeked"));
		await Bun.sleep(0);
	}

	async canPlay() {
		this.dispatchEvent(new Event("canplay"));
		await Bun.sleep(0);
	}
}

test("playback interrupted by loading starts again once the stream can play", async () => {
	const video = new FakeVideo();
	video.refusal = "AbortError";
	await video.follow();
	expect(video.player.paused).toBe(false);

	video.refusal = undefined;
	await video.canPlay();

	expect(video.paused).toBe(false);
	expect(video.plays).toBe(2);
	expect(video.player.paused).toBe(false);
});

test("playback that resumes partway starts once the seek there is over", async () => {
	const video = new FakeVideo();
	video.seeking = true;
	await video.follow();
	await video.canPlay();
	expect(video.plays).toBe(0);

	await video.seeked();

	expect(video.paused).toBe(false);
	expect(video.plays).toBe(1);
});

test("a browser that won't play without a tap shows as paused, and one tap starts it", async () => {
	const video = new FakeVideo();
	video.refusal = "AbortError";
	await video.follow();

	video.refusal = "NotAllowedError";
	await video.canPlay();
	expect(video.player.paused).toBe(true);

	await video.follow();
	video.refusal = undefined;
	video.player.paused = false;
	await video.follow();

	expect(video.paused).toBe(false);
	expect(video.player.paused).toBe(false);
});

test("a stream that becomes ready doesn't override the viewer's pause", async () => {
	const video = new FakeVideo();
	video.refusal = "AbortError";
	await video.follow();

	video.refusal = undefined;
	video.player.paused = true;
	await video.follow();
	await video.canPlay();

	expect(video.paused).toBe(true);
	expect(video.plays).toBe(1);
});

test("a video that already plays isn't started again after buffering", async () => {
	const video = new FakeVideo();
	await video.follow();
	await video.canPlay();
	await video.canPlay();

	expect(video.plays).toBe(1);
});

test("pausing the player pauses the video", async () => {
	const video = new FakeVideo();
	await video.follow();
	video.player.paused = true;
	await video.follow();

	expect(video.paused).toBe(true);
});
