import { describe, expect, test } from "bun:test";

import { spokenWords } from "./whisper";
import type { Transcript } from "./whisper";

/**
 * A whisper.cpp transcript: segments of tokens, each its text and its
 * `t_dtw` in hundredths of a second, or -1 for none.
 */
class Heard {
	readonly #transcript: Transcript;

	constructor(segments: [string, number][][]) {
		this.#transcript = {
			transcription: segments.map((tokens) => ({
				tokens: tokens.map(([text, at]) => ({
					t_dtw: at,
					text,
				})),
			})),
		};
	}

	/** The words said, as text, start and end, rounded to milliseconds. */
	words() {
		return spokenWords(this.#transcript).map((word) => [
			word.text,
			Math.round(word.start * 1000) / 1000,
			Math.round(word.end * 1000) / 1000,
		]);
	}
}

describe("spokenWords", () => {
	test("joins tokens into words and starts each 0.2 s before dynamic time warping puts it", () => {
		const heard = new Heard([
			[
				["[_BEG_]", -1],
				[" Bring", 150],
				[" all", 170],
				[" weap", 200],
				["ons", 215],
				["!", 230],
				["[_TT_100]", 250],
			],
		]);

		expect(heard.words()).toEqual([
			["Bring", 1.3, 1.5],
			["all", 1.5, 1.8],
			["weapons!", 1.8, 2.4],
		]);
	});

	test("ends a word where the next starts, at most 0.6 s after it starts, across segments", () => {
		const heard = new Heard([
			[
				[" Yes", 100],
				[" sir", 120],
			],
			[
				[" Go", 500],
				[" now", 503],
			],
		]);

		expect(heard.words()).toEqual([
			["Yes", 0.8, 1],
			["sir", 1, 1.6],
			["Go", 4.8, 4.85],
			["now", 4.83, 5.43],
		]);
	});

	test("leaves out tokens without a time, and words without a letter or digit, which still end the word before", () => {
		const heard = new Heard([
			[
				[" Run", 100],
				[" ♪", 140],
				[" away", -1],
				[" 2", 300],
				[" -", 320],
			],
		]);

		expect(heard.words()).toEqual([
			["Run", 0.8, 1.2],
			["2", 2.8, 3],
		]);
	});

	test("starts no word before the audio does", () => {
		const heard = new Heard([[["Hi", 5]]]);

		expect(heard.words()).toEqual([["Hi", 0, 0.6]]);
	});
});
