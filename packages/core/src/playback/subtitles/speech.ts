import { defined } from "@sora/shared";

import type { SpokenWord } from "./refine";
import type { Cue } from "./vtt";

/**
 * The words of a transcript's cues, such as a dub's own AI subtitles, as
 * speech found in its audio. A transcript times whole lines, not words, so
 * each word gets a share of its cue's time by its length; a match then
 * lands on the right line, and within a line about where the word is said.
 */
export const transcriptWords = (cues: Cue[]): SpokenWord[] =>
	cues.flatMap((cue) => {
		const words = cue.text.split(/\s+/u).filter(Boolean);

		/** A word's length, with the space after it, so a one-letter word still takes time. */
		const lengths = words.map((word) => word.length + 1);

		const seconds = (cue.end - cue.start) / lengths.reduce((total, length) => total + length, 0);
		let { start } = cue;

		return words.map((text, index) => {
			const end = start + defined(lengths[index]) * seconds;

			const word = {
				end,
				start,
				text,
			};

			start = end;

			return word;
		});
	});
