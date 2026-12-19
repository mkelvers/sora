import { describe, expect, test } from "bun:test";

import { judgeSongs } from "./detect";
import { found } from "./detect.fixture";

describe("judgeSongs", () => {
	test("takes where the opening and ending songs play", () => {
		expect(
			judgeSongs([found("opening", 58.3, 147.9), found("ending", 1330.2, 1420)], 1430),
		).toEqual({
			ending: {
				end: 1420,
				start: 1330.2,
			},
			opening: {
				end: 147.9,
				start: 58.3,
			},
		});
	});

	test("ignores a snippet of a song, which plays as background music", () => {
		// Skeleton Knight episode 12: 63% of the opening plays over a fight.
		expect(judgeSongs([found("opening", 791.8, 874.7, 0.63)], 1430)).toEqual({
			ending: null,
			opening: null,
		});
	});

	test("gives no opening when the opening song plays only late, with the ending after it", () => {
		// JUJUTSU KAISEN Season 3 episode 12: the opening plays over the final fight.
		expect(
			judgeSongs([found("opening", 1283.8, 1373.5), found("ending", 1621.3, 1710.7)], 1712),
		).toEqual({
			ending: {
				end: 1710.7,
				start: 1621.3,
			},
			opening: "none",
		});
	});

	test("takes an opening song that closes an episode with no ending as its ending", () => {
		// Dr. STONE episode 1 ends on its opening.
		expect(judgeSongs([found("opening", 1341.2, 1431.1)], 1447)).toEqual({
			ending: {
				end: 1431.1,
				start: 1341.2,
			},
			opening: "none",
		});
	});

	test("takes the opening at its first whole play, not a fuller repeat over the climax", () => {
		const judged = judgeSongs(
			[
				found("opening", 1140, 1230, 1),
				found("opening", 90, 180, 0.9),
				found("ending", 1330, 1420),
			],
			1430,
		);

		expect(judged.opening).toEqual({
			end: 180,
			start: 90,
		});
	});

	test("prefers a song read whole to one cut off at the edge of what was read", () => {
		const judged = judgeSongs(
			[found("opening", 280, 362, 0.91, true), found("opening", 280, 370, 1)],
			1430,
		);

		expect(judged.opening).toEqual({
			end: 370,
			start: 280,
		});
	});

	test("takes the most complete match when a kind is found more than once", () => {
		expect(
			judgeSongs([found("ending", 1311, 1400, 0.85), found("ending", 1287, 1377, 1)], 1430).ending,
		).toEqual({
			end: 1377,
			start: 1287,
		});
	});

	test("gives no ending when an ending song plays whole in the first half, over the story", () => {
		// 86 EIGHTY-SIX Part 2 episode 12: the finale plays both its endings and the opening over the story.
		expect(
			judgeSongs(
				[
					found("ending", 536.9, 623.8, 0.94),
					found("opening", 1069.4, 1157.8, 0.98),
					found("ending", 1169.3, 1413.8, 0.93),
				],
				1420,
			),
		).toEqual({
			ending: "none",
			opening: "none",
		});
	});

	test("keeps an ending with much of the episode after it", () => {
		// 86 EIGHTY-SIX episode 10: the credits roll at 15:10, with a third of the episode to go.
		expect(
			judgeSongs(
				[
					found("opening", 134.1, 223.7),
					found("ending", 910.3, 998.1),
					found("ending", 1293.4, 1355.8, 0.73),
				],
				1420,
			).ending,
		).toEqual({
			end: 998.1,
			start: 910.3,
		});
	});

	test("keeps an ending that takes up most of a short episode", () => {
		expect(judgeSongs([found("ending", 80, 170)], 180).ending).toEqual({
			end: 170,
			start: 80,
		});
	});

	test("ignores a snippet of an ending song in the first half", () => {
		expect(
			judgeSongs([found("ending", 400, 450, 0.55), found("ending", 1311, 1400)], 1430).ending,
		).toEqual({
			end: 1400,
			start: 1311,
		});
	});
});
