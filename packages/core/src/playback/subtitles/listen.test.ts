import { describe, expect, test } from "bun:test";

import { spokenCues } from "./listen";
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
