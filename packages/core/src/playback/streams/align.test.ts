import { describe, expect, test } from "bun:test";

import { defined } from "@sora/shared";

import { align, invertShifts, shiftTime } from "./align";
import type { TimelineShift } from "./align";
import { episodes } from "./align-episodes.fixture";
import { Encode } from "./align.fixture";
import type { Changes } from "./align.fixture";

/** What `align` found, as the tests look at it. */
class Found {
	readonly #shifts: TimelineShift[];

	constructor(shifts: TimelineShift[] | null) {
		this.#shifts = defined(shifts);
	}

	/** The shifts to the second, centisecond and part per million; `+ 0` turns -0 into 0. */
	get rounded() {
		return this.#shifts.map(({ from, offset, rate }) => ({
			from: Math.round(from),
			offset: Math.round(offset * 100) / 100 + 0,
			ppm: Math.round(rate * 1e6) + 0,
		}));
	}

	/** The share of the sub's boundaries moved to within a frame of one of the dub's. */
	matched(sub: number[], dub: number[]) {
		return (
			sub.filter((time) => {
				const moved = shiftTime(this.#shifts, time);

				return dub.some((other) => Math.abs(other - moved) <= 0.04);
			}).length / sub.length
		);
	}

	/** How far 95% of the picture is moved from where `changes` put it, in seconds. */
	error95(encode: Encode, changes: Changes) {
		const errors = encode.boundaries
			.flatMap((time) => {
				const truth = changes.map(time);

				if (truth === null) {
					return [];
				}

				return [Math.abs(shiftTime(this.#shifts, time) - truth)];
			})
			.toSorted((left, right) => left - right);

		return defined(errors[Math.floor(errors.length * 0.95)]);
	}
}

describe("align on real episodes", () => {
	test("follows a dub that drifts slowly away from its sub", () => {
		const { sub, dub } = episodes.ragnaCrimson11;

		const shifts = defined(align(sub, dub));
		const found = new Found(shifts);

		// The dub runs 203 ppm fast from 438 s on. Held at one offset, it lost
		// the dub's boundaries from 1120 s on and jumped to a stray -9.59 s.
		expect(found.rounded).toEqual([
			{
				from: 0,
				offset: 0,
				ppm: 0,
			},
			{
				from: 439,
				offset: -0.02,
				ppm: -203,
			},
		]);
		// Measured near 1400 s: the dub's cuts come 0.2 to 0.24 s early.
		expect(shiftTime(shifts, 1400) - 1400).toBeLessThanOrEqual(-0.2);
		expect(shiftTime(shifts, 1400) - 1400).toBeGreaterThanOrEqual(-0.24);
		expect(found.matched(sub, dub)).toBeGreaterThan(0.9);
	});

	test("follows a jump of a quarter second", () => {
		const { sub, dub } = episodes.mobPsycho2Episode6;

		const found = new Found(align(sub, dub));

		expect(found.rounded).toEqual([
			{
				from: 0,
				offset: -0.13,
				ppm: 0,
			},
			{
				from: 681,
				offset: 0.13,
				ppm: 0,
			},
		]);
		expect(found.matched(sub, dub)).toBeGreaterThan(0.9);
	});

	test("matches a dub at NTSC speed to its sub", () => {
		const { sub, dub } = episodes.haikyuMovie;

		const found = new Found(align(sub, dub));

		expect(found.rounded).toEqual([
			{
				from: 0,
				offset: -0.96,
				ppm: 1000,
			},
		]);
		expect(found.matched(sub, dub)).toBeGreaterThan(0.8);
	});

	test("follows a dub that adds footage three times", () => {
		const { sub, dub } = episodes.spyFamilyEpisode8;

		expect(new Found(align(sub, dub)).rounded).toEqual([
			{
				from: 0,
				offset: 8.02,
				ppm: 0,
			},
			{
				from: 85,
				offset: 10.01,
				ppm: 0,
			},
			{
				from: 551,
				offset: 12.01,
				ppm: 0,
			},
			{
				from: 692,
				offset: 14.01,
				ppm: 0,
			},
		]);
	});

	test("follows a dub that leaves footage out", () => {
		const { sub, dub } = episodes.demonSlayerEpisode10;

		expect(new Found(align(sub, dub)).rounded).toEqual([
			{
				from: 0,
				offset: 0.01,
				ppm: 0,
			},
			{
				from: 88,
				offset: -59.92,
				ppm: 0,
			},
			{
				from: 639,
				offset: -67.05,
				ppm: 0,
			},
		]);
	});

	test("refuses a dub cut every 4 s, which has no scene cuts to align by", () => {
		const { sub, dub } = episodes.slime4Episode10;

		expect(align(sub, dub)).toBeNull();
	});
});

describe("align on made-up encodes", () => {
	const cases: {
		name: string;
		changes: Changes;
		count?: number;
		pieces: number;
		within?: number;
	}[] = [
		{
			changes: {
				// Encodes at one frame rate are a whole number of frames apart.
				map: (time) => time + 2.48,
			},
			name: "a constant offset",
			pieces: 1,
		},
		{
			changes: {
				map: (time) => {
					if (time < 600) {
						return time - 1;
					}

					return time + 12.4;
				},
			},
			name: "a jump of 13.4 s",
			pieces: 2,
		},
		{
			changes: {
				map: (time) => time * (1 - 170e-6),
			},
			name: "a drift of -170 ppm",
			pieces: 1,
		},
		{
			changes: {
				extra: 0.1,
				jitter: 0.3,
				map: (time) => time * (1 - 170e-6),
				missing: 0.15,
			},
			name: "a drift of -170 ppm with jitter and missing and extra cuts",
			pieces: 1,
		},
		{
			changes: {
				jitter: 0.3,
				map: (time) => {
					if (time < 450) {
						return time * (1 - 170e-6);
					}

					return (time + 10) * (1 - 170e-6);
				},
			},
			name: "a drift of -170 ppm and a jump of 10 s",
			pieces: 2,
		},
		{
			changes: {
				jitter: 0.3,
				map: (time) => time * 1.001,
			},
			name: "a drift of 1000 ppm",
			pieces: 1,
		},
		{
			changes: {
				jitter: 0.3,
				map: (time) => time * 1.003,
			},
			name: "a drift of 3000 ppm",
			pieces: 1,
		},
		{
			changes: {
				map: (time) => (time * 25) / 24,
			},
			name: "PAL's 4% speed-up",
			pieces: 1,
		},
		{
			changes: {
				jitter: 0.3,
				map: (time) => {
					if (time < 750) {
						return time;
					}

					return time + 0.32;
				},
			},
			name: "a jump of 0.32 s",
			pieces: 2,
		},
		{
			changes: {
				jitter: 0.3,
				map: (time) => {
					if (time < 750) {
						return time;
					}

					return time + 0.16;
				},
			},
			name: "a jump of 0.16 s",
			pieces: 2,
		},
		{
			changes: {
				jitter: 0.3,
				map: (time) => {
					if (time < 150) {
						return time;
					}

					if (time < 211) {
						return null;
					}

					return time - 61;
				},
			},
			name: "61 s left out",
			pieces: 2,
		},
		{
			changes: {
				jitter: 0.5,
				map: (time) => time,
			},
			name: "jitter alone",
			pieces: 1,
		},
		{
			changes: {
				jitter: 0.3,
				map: (time) => time * (1 - 170e-6),
				missing: 0.1,
			},
			count: 1500,
			name: "a movie's 1500 cuts drifting -170 ppm",
			pieces: 1,
		},
		{
			changes: {
				jitter: 0.3,
				map: (time) => time * (1 - 170e-6),
			},
			count: 50,
			name: "a short OAD's 50 cuts drifting -170 ppm",
			pieces: 1,
			// 4.6 minutes drift 47 ms in all, too little for a rate of its own to
			// pay, so the offset between stays within a frame.
			within: 0.04,
		},
	];

	// Half a frame: one frame of jitter on some cuts moves a short piece's mean that far.
	for (const { name, changes, count, pieces, within = 0.02 } of cases) {
		test(`follows ${name}`, () => {
			const encode = new Encode(7, count);

			const shifts = align(encode.boundaries, encode.other(changes));

			expect(shifts).toHaveLength(pieces);
			expect(new Found(shifts).error95(encode, changes)).toBeLessThanOrEqual(within);
		});
	}

	test("misses a jump back within half a minute, as too short to tell from stray matches", () => {
		const encode = new Encode(7);

		const changes: Changes = {
			jitter: 0.3,
			map: (time) => {
				if (time < 400) {
					return time;
				}

				if (time < 430) {
					return time + 5;
				}

				return time + 2;
			},
		};

		const shifts = defined(align(encode.boundaries, encode.other(changes)));

		expect(shiftTime(shifts, 415) - 415).not.toBeCloseTo(5, 0);
		expect(new Found(shifts).error95(encode, changes)).toBeLessThanOrEqual(0.02);
	});

	test("ignores a few stray boundaries", () => {
		const encode = new Encode(3);

		const strays = encode.boundaries.map((time, index) => {
			if (index === 100 || index === 101) {
				return time + 57;
			}

			return time;
		});

		expect(align(encode.boundaries, strays)).toEqual([
			{
				from: 0,
				offset: 0,
				rate: 0,
			},
		]);
	});

	test("refuses encodes of different episodes", () => {
		expect(align(new Encode(4).boundaries, new Encode(5).boundaries)).toBeNull();
	});
});

describe("shiftTime", () => {
	test("moves a time by the shift it falls in, at its rate", () => {
		const shifts = [
			{
				from: 0,
				offset: -1,
				rate: 0,
			},
			{
				from: 100,
				offset: 12,
				rate: 0.001,
			},
		];

		expect(shiftTime(shifts, 50)).toBe(49);
		expect(shiftTime(shifts, 150)).toBeCloseTo(162.05, 9);
	});
});

describe("invertShifts", () => {
	test("maps the dub's timeline back onto the sub's, piece by piece", () => {
		// The sub runs 1 s early, then 12.4 s late after footage the dub adds at 600 s.
		const toDub = [
			{
				from: 0,
				offset: -1,
				rate: 0,
			},
			{
				from: 600,
				offset: 12.4,
				rate: 0,
			},
		];

		const toSub = invertShifts(toDub);

		expect(shiftTime(toSub, 99)).toBeCloseTo(100, 9);
		expect(shiftTime(toSub, 612.4)).toBeCloseTo(600, 9);
		expect(shiftTime(toSub, 712.4)).toBeCloseTo(700, 9);
	});

	test("brings every time back where it was through drift and footage left out", () => {
		// The dub leaves out the sub's 150 to 211 s, then drifts 203 ppm fast from 438.5 s.
		const toDub = [
			{
				from: 0,
				offset: 0,
				rate: 0,
			},
			{
				from: 211,
				offset: -61,
				rate: 0,
			},
			{
				from: 438.5,
				offset: -61.02,
				rate: -0.000203,
			},
		];

		const toSub = invertShifts(toDub);

		// 1000 s on, the dub's picture is 0.203 s further ahead.
		expect(shiftTime(toSub, shiftTime(toDub, 1438.5))).toBeCloseTo(1438.5, 9);
		expect(shiftTime(toDub, 1438.5)).toBeCloseTo(1438.5 - 61.02 - 0.203, 9);

		for (let time = 0; time < 1500; time += 0.5) {
			const leftOut = time >= 150 && time < 211;

			if (!leftOut) {
				expect(shiftTime(toSub, shiftTime(toDub, time))).toBeCloseTo(time, 9);
			}
		}
	});
});
