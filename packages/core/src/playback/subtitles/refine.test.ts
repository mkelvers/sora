import { describe, expect, test } from "bun:test";

import { defined } from "@sora/shared";

import { retimeCues } from "./refine";
import type { SpokenWord } from "./refine";
import type { Cue } from "./vtt";

/**
 * A script of one cue every five seconds, three seconds long, each of
 * distinct made-up words, so a line never shares one with another by accident.
 */
const script: Cue[] = Array.from({ length: 40 }, (_, line) => ({
	end: line * 5 + 3,
	start: line * 5,
	text: Array.from({ length: 5 }, (_unused, index) => `zq${line * 7 + index}x`).join(" "),
}));

/** The dub saying each line of its cues, word by word. */
class Dub {
	readonly #cues: Cue[];

	constructor(cues: Cue[]) {
		this.#cues = cues;
	}

	/** The words, `offset` seconds later than the cues and each line `seconds` long, without the lines `skipping`. */
	words(offset: number, seconds = 1.5, skipping: number[] = []): SpokenWord[] {
		return this.#cues.flatMap((cue, line) => {
			if (skipping.includes(line)) {
				return [];
			}

			const words = cue.text.split(" ");

			return words.map((text, index) => ({
				end: cue.start + offset + ((index + 1) * seconds) / words.length,
				start: cue.start + offset + (index * seconds) / words.length,
				text,
			}));
		});
	}
}

describe("retimeCues", () => {
	test("moves each cue to when its words are spoken, with a little lead and tail", () => {
		const cues = script.slice(0, 30);
		const refinement = retimeCues(cues, new Dub(cues).words(10.4), null);

		expect(refinement?.anchors).toHaveLength(30);
		const [first, second] = defined(refinement).anchors;
		expect(first?.movedStart).toBeCloseTo(10.4 - 0.15, 2);
		expect(first?.movedEnd).toBeCloseTo(10.4 + 1.5 + 0.25, 2);
		expect(second?.movedStart).toBeCloseTo(5 + 10.4 - 0.15, 2);
	});

	test("finds the offset between the timelines without being told it", () => {
		const cues = script.slice(0, 30);
		const refinement = retimeCues(cues, new Dub(cues).words(-61.04), null);

		expect(refinement?.shifts).toHaveLength(1);
		expect(refinement?.shifts[0]?.offset).toBeCloseTo(-61.04 - 0.1, 0);
	});

	test("shortens a cue that stays up long after its line is spoken", () => {
		const cues = script.slice(0, 30).map((cue) => ({
			...cue,
			end: cue.start + 4.8,
		}));

		const refinement = retimeCues(cues, new Dub(cues).words(0.3, 1.2), null);

		const [anchor] = defined(refinement).anchors;
		expect(defined(anchor).movedEnd - defined(anchor).movedStart).toBeLessThan(2);
		expect(defined(anchor).end - defined(anchor).start).toBeCloseTo(4.8, 5);
	});

	test("leaves a cue nobody says, such as a sign, to the offset", () => {
		const cues = script.slice(0, 30);
		cues[10] = {
			end: 53,
			start: 50,
			text: "Hidden Inventory",
		};
		const refinement = retimeCues(cues, new Dub(cues).words(2, 1.5, [10]), null);

		expect(refinement?.anchors).toHaveLength(29);
		expect(refinement?.anchors.some((anchor) => anchor.start === 50)).toBe(false);
	});

	test("follows an offset that changes where the dub adds footage", () => {
		const cues = script;
		const words = [...new Dub(cues.slice(0, 20)).words(8), ...new Dub(cues.slice(20)).words(10)];
		const refinement = retimeCues(cues, words, null);

		expect(refinement?.shifts.map((shift) => Math.round(shift.offset))).toEqual([8, 10]);
		expect(refinement?.shifts[1]?.from).toBeCloseTo(100, 0);
	});

	test("keeps the picture's offset when the speech agrees with it", () => {
		const cues = script.slice(0, 30);

		const refinement = retimeCues(cues, new Dub(cues).words(7.2), [
			{
				from: 0,
				offset: 7.01,
				rate: 0,
			},
		]);

		expect(refinement?.shifts).toEqual([
			{
				from: 0,
				offset: 7.01,
				rate: 0,
			},
		]);
	});

	test("keeps the rate of a picture that drifts when the speech agrees with it", () => {
		const cues = script.slice(0, 30);

		const picture = [
			{
				from: 0,
				offset: 7.01,
				rate: -0.0002,
			},
		];

		expect(retimeCues(cues, new Dub(cues).words(7.2), picture)?.shifts).toEqual(picture);
	});

	test("opens on the dub's reworded sentence before the shared words", () => {
		const cues = script.slice(0, 30);
		cues[10] = {
			end: 53.8,
			start: 50,
			text: "Talk to the guild treasurer.",
		};
		const spoken = [...cues];
		spoken[10] = {
			...defined(cues[10]),
			text: "Before making that decision, talk to the guild treasurer.",
		};

		const picture = [
			{
				from: 0,
				offset: 0,
				rate: 0,
			},
		];

		const refinement = retimeCues(cues, new Dub(spoken).words(0.25, 3.6), picture);

		const anchor = defined(refinement).anchors.find((candidate) => candidate.start === 50);
		expect(anchor?.movedStart).toBeCloseTo(50.1, 2);
	});

	test("leaves a cue on the picture when the shared words have no nearby speech onset", () => {
		const cues = script.slice(0, 30);
		cues[10] = {
			end: 53,
			start: 50,
			text: "Talk to the guild treasurer.",
		};
		const spoken = [...cues];
		spoken[10] = {
			...defined(cues[10]),
			start: 48.8,
			text: "Before making that kind of decision even once, talk to the guild treasurer.",
		};

		const words = [
			...new Dub(spoken.slice(0, 10)).words(0.25),
			...new Dub(spoken.slice(10, 11)).words(0, 5),
			...new Dub(spoken.slice(11)).words(0.25),
		];

		const picture = [
			{
				from: 0,
				offset: 0,
				rate: 0,
			},
		];

		const refinement = retimeCues(cues, words, picture);

		expect(defined(refinement).anchors.some((anchor) => anchor.start === 50)).toBe(false);

		expect(refinement?.shifts).toEqual(picture);
	});

	test("matches words a recognizer misheard by a letter, as in a character's name", () => {
		const cues = script.slice(0, 30).map((cue) => ({
			...cue,
			text: `${cue.text} Frieren`,
		}));

		const words = new Dub(cues).words(3).map((word) => {
			if (word.text !== "Frieren") {
				return word;
			}

			return {
				...word,
				text: "Freeran.",
			};
		});

		expect(retimeCues(cues, words, null)?.anchors).toHaveLength(30);
	});

	test("does not move cues past one another", () => {
		const cues = script.slice(0, 30);
		const refinement = retimeCues(cues, new Dub(cues).words(1, 4.5), null);

		for (const [index, anchor] of defined(refinement).anchors.entries()) {
			const next = defined(refinement).anchors[index + 1];

			if (next) {
				expect(anchor.movedEnd).toBeLessThanOrEqual(next.movedStart);
			}
		}
	});

	test("leaves cues that show together in the sub showing together", () => {
		const cues = script.slice(0, 30);
		cues.splice(5, 0, { ...defined(cues[5]) });
		const refinement = retimeCues(cues, new Dub(cues).words(1), null);

		const [first, second] = defined(refinement).anchors.filter((anchor) => anchor.start === 25);
		expect(defined(first).movedEnd - defined(first).movedStart).toBeGreaterThan(1.5);
		expect(defined(second).movedStart).toBeCloseTo(defined(first).movedStart, 5);
	});

	test("places a cue by when it is said when the dub words it differently", () => {
		const cues = script.slice(0, 30);
		const words = new Dub(cues).words(2);

		const reworded = cues.map((cue, line) => {
			if (line === 10) {
				return {
					...cue,
					text: "qqa qqb qqc",
				};
			}

			return cue;
		});

		const refinement = retimeCues(reworded, words, null);

		const anchor = defined(refinement).anchors.find((candidate) => candidate.start === 50);
		expect(anchor?.movedStart).toBeCloseTo(52 - 0.15, 1);
	});

	test("gives up when the dub does not speak the sub's script", () => {
		const cues = script.slice(0, 30);

		const other = script.slice(0, 30).map((cue) => ({
			...cue,
			text: cue.text.replaceAll("zq", "yv"),
		}));

		expect(retimeCues(cues, new Dub(other).words(2), null)).toBeNull();
	});

	test("gives up when the dub would say the first half of the script after the second", () => {
		const [first, second] = [script.slice(0, 20), script.slice(20)];
		const words = [...new Dub(second).words(-100), ...new Dub(first).words(100)];

		expect(retimeCues(script, words, null)).toBeNull();
	});

	test("follows an offset that changes where the dub cuts footage", () => {
		const [first, second] = [script.slice(0, 20), script.slice(25)];
		const words = [...new Dub(first).words(0), ...new Dub(second).words(-25)];
		const refinement = retimeCues([...first, ...second], words, null);

		expect(refinement?.anchors).toHaveLength(35);
		expect(refinement?.anchors.at(-1)?.movedStart).toBeCloseTo(195 - 25 - 0.15, 2);
	});

	test("follows a cut when the sub still has the lines the dub cut", () => {
		// Lines 20 to 24 are said nowhere, and the picture shows the 25 s cut.
		const [first, second] = [script.slice(0, 20), script.slice(25)];
		const words = [...new Dub(first).words(0), ...new Dub(second).words(-25)];

		const refinement = retimeCues(script, words, [
			{
				from: 0,
				offset: 0,
				rate: 0,
			},
			{
				from: defined(script[25]).start - 1,
				offset: -25,
				rate: 0,
			},
		]);

		expect(refinement?.anchors.at(-1)?.movedStart).toBeCloseTo(195 - 25 - 0.15, 2);
	});

	test("gives up when the dub would go back further than the picture's cut", () => {
		const [first, second] = [script.slice(0, 20), script.slice(20)];
		const words = [...new Dub(second).words(-100), ...new Dub(first).words(100)];

		const refinement = retimeCues(script, words, [
			{
				from: 0,
				offset: 0,
				rate: 0,
			},
			{
				from: 100,
				offset: -25,
				rate: 0,
			},
		]);

		expect(refinement).toBeNull();
	});

	test("gives up when only a few lines match", () => {
		const cues = script.slice(0, 30);

		expect(retimeCues(cues, new Dub(cues.slice(0, 3)).words(2), null)).toBeNull();
	});
});
