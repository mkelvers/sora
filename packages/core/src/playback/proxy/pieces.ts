import { defined } from "@sora/shared";

import type { CueText } from "./cue-text";

interface TimedText {
	start: number;
	end: number;
	text: CueText;
}

export class Pieces {
	/** When each piece starts and ends, each in order. */
	readonly #starts: number[];
	readonly #ends: number[];

	constructor(cues: readonly TimedText[]) {
		const pieces = cues.filter((cue) => Pieces.#isShort(cue));
		this.#starts = pieces.map((cue) => cue.start).toSorted((left, right) => left - right);
		this.#ends = pieces.map((cue) => cue.end).toSorted((left, right) => left - right);
	}

	animate(cue: TimedText) {
		/** How many pieces must show during one, itself included, for it to be part of an animation. */
		const fewestTogether = 8;

		const together = Pieces.#before(this.#starts, cue.end) - Pieces.#before(this.#ends, cue.start);

		return Pieces.#isShort(cue) && together >= fewestTogether;
	}

	static #isShort(cue: TimedText) {
		/** The longest a piece is, in characters: a syllable such as `tsu`. */
		const longest = 3;

		return [...cue.text.plain.trim()].length <= longest;
	}

	static #before(times: number[], limit: number) {
		let low = 0;
		let high = times.length;

		while (low < high) {
			const middle = Math.floor((low + high) / 2);

			if (defined(times[middle]) < limit) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}

		return low;
	}
}
