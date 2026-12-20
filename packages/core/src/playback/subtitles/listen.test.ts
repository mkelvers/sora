import { describe, expect, test } from "bun:test";

import { StreamUpstreamError } from "../proxy/upstream-error";
import { YieldedError } from "./download";
import { hearDub, spokenCues, SubtitleRefinementError } from "./listen";
import { FakeEpisode } from "./listen.fixture";
import type { Cue } from "./vtt";

/** A subtitle track of lines, each its start and text, showing for a second. */
class Track {
	readonly #cues: Cue[];

	constructor(lines: [number, string][]) {
		this.#cues = lines.map(([start, text]) => ({
			end: start + 1,
			start,
			text,
		}));
	}

	/** The cues that can be said, in order. */
	spoken() {
		return spokenCues(this.#cues);
	}
}

describe("spokenCues", () => {
	test("leaves out the letters of an animated sign and drawing commands, keeping the lines", () => {
		const track = new Track([
			[1, "Arise."],
			[1.1, "a"],
			[1.2, "r"],
			[1.3, "m 2 0 l 1920 0 1920 160 0 160"],
			[2, "I'll protect you."],
		]);

		expect(track.spoken().map((cue) => cue.text)).toEqual(["Arise.", "I'll protect you."]);
	});

	test("counts letters only outside markup, and in any alphabet", () => {
		const track = new Track([
			[1, "<i>a</i>"],
			[2, "<i>Run!</i>"],
			[3, "Ça va"],
		]);

		expect(track.spoken().map((cue) => cue.text)).toEqual(["<i>Run!</i>", "Ça va"]);
	});

	test("puts the lines in the order they show", () => {
		const track = new Track([
			[5, "Later line"],
			[2, "Earlier line"],
		]);

		expect(track.spoken().map((cue) => cue.start)).toEqual([2, 5]);
	});
});

describe("hearDub", () => {
	const request = {
		episode: 1,
		seriesId: "series",
	};

	test("skips downloading and transcribing when the dub already has dialogue", async () => {
		const episode = new FakeEpisode();
		episode.hasDubDialogue = true;

		const heard = await hearDub(
			request,
			{ keepGoing: () => Promise.resolve(true) },
			episode.dependencies,
		);

		expect(episode.downloaded).toBe(false);
		expect(heard).toBeNull();
	});

	test("waits for neither power nor memory when the dub already has dialogue", async () => {
		const episode = new FakeEpisode();
		episode.hasDubDialogue = true;

		await hearDub(
			request,
			{
				keepGoing: () => Promise.resolve(true),
			},
			episode.dependencies,
		);

		expect(episode.steps).toEqual(["resolved"]);
	});

	test("resolves the streams again after waiting, so the audio downloads from fresh URLs", async () => {
		const episode = new FakeEpisode();

		await hearDub(
			request,
			{
				keepGoing: () => Promise.resolve(true),
			},
			episode.dependencies,
		);

		expect(episode.steps).toEqual(["resolved", "waited", "resolved", "downloaded"]);
	});

	test("stops before downloading when someone started streaming during the wait", async () => {
		const episode = new FakeEpisode();

		await expect(
			hearDub(
				request,
				{
					keepGoing: () => Promise.resolve(false),
				},
				episode.dependencies,
			),
		).rejects.toBeInstanceOf(YieldedError);
		expect(episode.downloaded).toBe(false);
	});

	test("fails without downloading the audio when a playlist cannot be read to align the pictures", async () => {
		const episode = new FakeEpisode();
		episode.playlistsReadable = false;

		await expect(
			hearDub(
				request,
				{
					keepGoing: () => Promise.resolve(true),
				},
				episode.dependencies,
			),
		).rejects.toBeInstanceOf(StreamUpstreamError);
		expect(episode.downloaded).toBe(false);
	});

	test("downloads and hears the audio once the pictures are aligned", async () => {
		const episode = new FakeEpisode();

		const heard = await hearDub(
			request,
			{
				keepGoing: () => Promise.resolve(true),
			},
			episode.dependencies,
		);

		expect(heard?.downloaded).toBe(1000);
		expect(heard?.refinement).not.toBeNull();
	});

	test("matches the dialogue, not a track of signs and songs listed before it", async () => {
		const episode = new FakeEpisode();
		episode.songs = true;

		const heard = await hearDub(
			request,
			{
				keepGoing: () => Promise.resolve(true),
			},
			episode.dependencies,
		);

		// Every line of the dialogue is said, and no lyric is.
		expect(heard?.refinement?.anchors).toHaveLength(50);
	});

	test("hands whisper.cpp the signal that gives up on hearing", async () => {
		const episode = new FakeEpisode();
		const { signal } = new AbortController();

		await hearDub(
			request,
			{
				keepGoing: () => Promise.resolve(true),
				signal,
			},
			episode.dependencies,
		);

		expect(episode.heardWith).toBe(signal);
	});

	test("fails when the sub's English subtitles cannot be read, rather than finding too few lines", async () => {
		const episode = new FakeEpisode();
		episode.lines = null;

		await expect(
			hearDub(
				request,
				{
					keepGoing: () => Promise.resolve(true),
				},
				episode.dependencies,
			),
		).rejects.toBeInstanceOf(SubtitleRefinementError);
		expect(episode.downloaded).toBe(false);
	});

	test("finds no script in a sub whose English subtitles have too few lines", async () => {
		const episode = new FakeEpisode();
		episode.lines = 10;

		const heard = await hearDub(
			request,
			{
				keepGoing: () => Promise.resolve(true),
			},
			episode.dependencies,
		);

		expect(heard?.downloaded).toBe(0);
		expect(heard?.refinement).toBeNull();
		expect(episode.downloaded).toBe(false);
	});
});
