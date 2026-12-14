import { describe, expect, test } from "bun:test";

import type { Cue } from "../subtitles/vtt";
import { timedTo } from "./track-timing";

/** A sub's dialogue: 40 distinct lines, one every 6 s from 10 s on. */
const sub: Cue[] = Array.from(
	{
		length: 40,
	},
	(_, index) => ({
		end: 14 + index * 6,
		start: 10 + index * 6,
		text: `Line number ${index} of the episode`,
	}),
);

/** How Baraou no Souretsu episode 23's dub lines up: 11 s after its sub throughout. */
const baraouShifts = [
	{
		from: 0,
		offset: 11,
		rate: 0,
	},
];

describe("timedTo", () => {
	test("finds a copy of the sub's track timed to the sub, even when the dub's picture is 11 s later, as for Baraou no Souretsu episode 23", () => {
		// Copies can differ in case, as when a dub's copy is set in capitals.
		const copy = sub.map((cue) => ({
			...cue,
			text: cue.text.toUpperCase(),
		}));

		expect(timedTo(copy, sub, baraouShifts)).toBe("sub");
	});

	test("finds a copy when how the encodes line up is unknown, as for That Time I Got Reincarnated as a Slime season 4 episode 16", () => {
		expect(timedTo(sub, sub, null)).toBe("sub");
	});

	test("finds a track timed to the dub, its lines near where the dub's picture puts them, as for Kaiju No. 8 episode 11", () => {
		// Re-timed by hand to the dub: each line within half a second of the shifted time.
		const retimed = sub.map((cue, index) => ({
			...cue,
			start: cue.start + 11 + 0.4 - (index % 2) * 0.7,
		}));

		expect(timedTo(retimed, sub, baraouShifts)).toBe("dub");
	});

	test("cannot tell a track timed to neither encode", () => {
		const elsewhere = sub.map((cue) => ({
			...cue,
			start: cue.start + 4,
		}));

		expect(timedTo(elsewhere, sub, baraouShifts)).toBeNull();
	});

	test("cannot tell a track that is no copy when how the encodes line up is unknown", () => {
		const retimed = sub.map((cue) => ({
			...cue,
			start: cue.start + 11,
		}));

		expect(timedTo(retimed, sub, null)).toBeNull();
	});

	test("cannot tell from too few shared lines, such as a different translation", () => {
		const translated = sub.map((cue, index) => {
			if (index < 30) {
				return {
					...cue,
					text: `Ligne ${index} de l'épisode`,
				};
			}

			return cue;
		});

		expect(timedTo(translated, sub, baraouShifts)).toBeNull();
	});

	test("pairs no line the sub says twice or that is too short to tell apart", () => {
		const repeated: Cue[] = Array.from(
			{
				length: 40,
			},
			(_, index) => {
				let text = "We have to go back now";

				if (index % 2 === 0) {
					text = "What?";
				}

				return {
					end: 14 + index * 6,
					start: 10 + index * 6,
					text,
				};
			},
		);

		expect(timedTo(repeated, repeated, baraouShifts)).toBeNull();
	});
});
