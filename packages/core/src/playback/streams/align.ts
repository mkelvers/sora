import { defined } from "@sora/shared";

import { Boundaries } from "./boundaries";

/**
 * From a point on one timeline on, where the same picture sits on another:
 * a time `t` lands at `t + offset + rate * (t - from)`, in seconds.
 *
 * `rate` is how much faster the other encode runs, such as -0.0002 for a dub
 * that loses 0.2 s over 1000 s, or 0.04 for PAL's 25 fps from 24. Encodes
 * that run at one speed have a rate of 0.
 */
export interface TimelineShift {
	from: number;
	offset: number;
	rate: number;
}

/** One boundary of the source matched to one of the target. */
interface Pair {
	/** The boundary's index in the source. */
	index: number;
	time: number;
	/** How far the target's matching boundary is from `time`. */
	offset: number;
}

/**
 * Matched boundary pairs, with running sums so the straight line through any
 * run of them, and how far the pairs stray from it, are found at once.
 *
 * Lines are fitted to the offsets less `base` per second, the rate the
 * encodes were matched at, so a run that keeps that rate needs no rate of its
 * own.
 */
class Pairs {
	/**
	 * What a run's own rate must save in squared seconds to be used. Without
	 * it, short runs take steep rates from one frame of jitter: at 0.01,
	 * Demon Slayer episode 10's first 88 s took 0.0012. It is half what a
	 * piece costs, so a slow drift takes a rate rather than a staircase of
	 * pieces.
	 */
	static readonly #ratePenalty = 0.02;

	readonly #base: number;
	readonly #time: Float64Array;
	readonly #offset: Float64Array;
	readonly #timeSquared: Float64Array;
	readonly #timeOffset: Float64Array;
	readonly #offsetSquared: Float64Array;

	constructor(pairs: Pair[], base: number) {
		this.#base = base;
		this.#time = new Float64Array(pairs.length + 1);
		this.#offset = new Float64Array(pairs.length + 1);
		this.#timeSquared = new Float64Array(pairs.length + 1);
		this.#timeOffset = new Float64Array(pairs.length + 1);
		this.#offsetSquared = new Float64Array(pairs.length + 1);

		for (const [index, pair] of pairs.entries()) {
			const left = pair.offset - base * pair.time;

			this.#time[index + 1] = defined(this.#time[index]) + pair.time;
			this.#offset[index + 1] = defined(this.#offset[index]) + left;
			this.#timeSquared[index + 1] = defined(this.#timeSquared[index]) + pair.time * pair.time;
			this.#timeOffset[index + 1] = defined(this.#timeOffset[index]) + pair.time * left;
			this.#offsetSquared[index + 1] = defined(this.#offsetSquared[index]) + left * left;
		}
	}

	/**
	 * The line through pairs `first` up to `end`, not included: through their
	 * mean time and offset, at the base rate unless a rate of its own strays
	 * less by more than it costs. `cost` is the squared seconds the pairs
	 * stray from it, plus that cost when it has a rate of its own.
	 */
	line(first: number, end: number) {
		const count = end - first;
		const time = defined(this.#time[end]) - defined(this.#time[first]);
		const offset = defined(this.#offset[end]) - defined(this.#offset[first]);

		const timeSpread =
			defined(this.#timeSquared[end]) - defined(this.#timeSquared[first]) - (time * time) / count;

		const together =
			defined(this.#timeOffset[end]) - defined(this.#timeOffset[first]) - (time * offset) / count;

		const flat =
			defined(this.#offsetSquared[end]) -
			defined(this.#offsetSquared[first]) -
			(offset * offset) / count;

		const meanTime = time / count;
		const meanOffset = this.#base * meanTime + offset / count;

		if (timeSpread > 1e-9) {
			const sloped = Math.max(0, flat - (together * together) / timeSpread) + Pairs.#ratePenalty;

			if (sloped < flat) {
				return {
					cost: sloped,
					meanOffset,
					meanTime,
					rate: this.#base + together / timeSpread,
				};
			}
		}

		return {
			cost: flat,
			meanOffset,
			meanTime,
			rate: this.#base,
		};
	}
}

/**
 * The candidate per row that matches most rows overall, paying `switchPenalty`
 * per change (Viterbi). By default an offset must win 6 matches to be worth
 * switching to, so stray matches cannot.
 */
export const bestPath = (matches: boolean[][], switchPenalty = 6) => {
	let scores = defined(matches[0]).map(Number);
	const cameFrom: number[][] = [];

	for (const row of matches.slice(1)) {
		const leader = scores.indexOf(Math.max(...scores));
		const switched = defined(scores[leader]) - switchPenalty;
		cameFrom.push(
			scores.map((stay, choice) => {
				if (stay >= switched) {
					return choice;
				}

				return leader;
			}),
		);
		scores = scores.map((stay, choice) => Math.max(stay, switched) + Number(row[choice]));
	}

	const path = [scores.indexOf(Math.max(...scores))];

	for (const step of cameFrom.toReversed()) {
		path.unshift(defined(step[defined(path[0])]));
	}

	return path;
};

/**
 * Maps one encode's timeline onto another's, such as a sub's onto its dub's,
 * from their HLS segment boundaries.
 *
 * Segments are cut at keyframes, and encoders put keyframes at scene cuts, so
 * two encodes of the same picture share most boundaries, shifted by however
 * much footage one adds or cuts before them. The shift can change along the
 * episode, such as after a dub's shorter opening, and can grow slowly where
 * one encode runs a little faster: Ragna Crimson episode 11's dub loses
 * 0.24 s over its last 1000 s.
 *
 * Every offset that many boundaries agree on is a candidate, and each
 * boundary takes the candidate that matches, changing only where enough
 * boundaries agree it should. Encodes that do not match at one speed are
 * tried again at the speeds of common frame rate conversions. The boundary
 * pairs matched along the way are then split into the pieces that fit them
 * best, each a straight line, paying for every piece and for every rate a
 * piece needs of its own, so a piece is only added where the encodes really
 * jump, and a rate only where they drift.
 *
 * A jump back within half a minute, about 6 boundaries, is too short to be
 * told from stray matches, and is missed.
 *
 * @param source - Segment start times of the encode to map from, ascending.
 * @param target - Segment start times of the encode to map onto, ascending.
 * @returns The shifts in order of `from`, the first from 0, or `null` when
 *   too few boundaries match for the encodes to be the same picture.
 */
export const align = (source: number[], target: number[]): TimelineShift[] | null => {
	/** Below this share of matching boundaries, the encodes are not the same episode. */
	const minimumMatched = 0.5;

	/** Speeds the source is tried at: as it is, then NTSC's 1000/1001 and PAL's 25/24 each way. */
	const ratios = [1, 1001 / 1000, 1000 / 1001, 25 / 24, 24 / 25];

	/** What each piece costs, in squared seconds of straying. */
	const pieceCost = 0.04;

	/** Fewer matched pairs than this cannot tell a jump from a stray match. */
	const minimumPairs = 4;

	if (source.length === 0 || target.length === 0) {
		return null;
	}

	const boundaries = new Boundaries(target);

	let tracked: {
		ratio: number;
		scaled: number[];
		offsets: number[];
		path: number[];
		pairs: Pair[];
	} | null = null;

	for (const ratio of ratios) {
		if (tracked && tracked.pairs.length >= minimumMatched * source.length) {
			break;
		}

		const scaled = source.map((time) => time * ratio);
		const offsets = boundaries.offsets(scaled);

		if (offsets.length === 0) {
			continue;
		}

		const matches = scaled.map((time) => offsets.map((offset) => boundaries.matches(time, offset)));

		const path = bestPath(matches);

		const pairs = path.flatMap((choice, index): Pair[] => {
			if (!matches[index]?.[choice]) {
				return [];
			}

			const time = defined(source[index]);

			return [
				{
					index,
					offset: boundaries.nearest(defined(scaled[index]) + defined(offsets[choice])) - time,
					time,
				},
			];
		});

		if (!tracked || pairs.length > tracked.pairs.length) {
			tracked = {
				offsets,
				pairs,
				path,
				ratio,
				scaled,
			};
		}
	}

	if (!tracked || tracked.pairs.length < minimumMatched * source.length) {
		return null;
	}

	const { offsets, pairs, path, ratio, scaled } = tracked;
	const base = ratio - 1;
	const fitted = new Pairs(pairs, base);

	// The cheapest split of the pairs into pieces: `cost[end]` is the least
	// any split of pairs up to `end` costs, `start[end]` where its last piece
	// starts.
	const cost = new Float64Array(pairs.length + 1).fill(Infinity);
	const start = new Int32Array(pairs.length + 1);
	const shortest = Math.min(minimumPairs, pairs.length);

	cost[0] = 0;

	for (let end = 1; end <= pairs.length; end += 1) {
		for (let first = 0; first <= end - shortest; first += 1) {
			const total = defined(cost[first]) + fitted.line(first, end).cost + pieceCost;

			if (total < defined(cost[end])) {
				cost[end] = total;
				start[end] = first;
			}
		}
	}

	const pieces: [number, number][] = [];

	for (let end = pairs.length; end > 0; end = defined(start[end])) {
		pieces.unshift([defined(start[end]), end]);
	}

	const shifts: TimelineShift[] = [];

	/** The source index of the last pair of the piece before. */
	let previous = -1;

	for (const [first, end] of pieces) {
		const head = defined(pairs[first]);
		const line = fitted.line(first, end);

		// A piece starts where the path moved onto its offset, which can be a
		// few boundaries before its first match.
		const onto = (index: number) => {
			const time = defined(source[index]);
			const candidate = defined(scaled[index]) + defined(offsets[defined(path[index])]) - time;
			const expected = head.offset + base * (time - head.time);

			return Math.abs(candidate - expected) <= 2 * Boundaries.tolerance;
		};

		let { index } = head;

		while (index - 1 > previous && onto(index - 1)) {
			index -= 1;
		}

		let from = 0;

		if (shifts.length > 0) {
			from = defined(source[index]);
		}

		shifts.push({
			from,
			offset: line.meanOffset + line.rate * (from - line.meanTime),
			rate: line.rate,
		});

		previous = defined(pairs[end - 1]).index;
	}

	return shifts;
};

/** Where a time on the source timeline lands on the target's. */
export const shiftTime = (shifts: TimelineShift[], time: number) => {
	const shift = shifts.findLast((candidate) => candidate.from <= time) ?? shifts[0];

	if (shift) {
		return time + shift.offset + shift.rate * (time - shift.from);
	}

	return time;
};

/**
 * The shifts that map the target timeline of `shifts` back onto its source,
 * such as a dub's onto its sub's. Each piece starts where its source piece
 * lands, and runs the other way at the inverse rate.
 */
export const invertShifts = (shifts: TimelineShift[]): TimelineShift[] =>
	shifts.map(({ from, offset, rate }, index) => {
		let start = 0;

		if (index !== 0) {
			start = shiftTime(shifts, from);
		}

		const back = from + (start - (from + offset)) / (1 + rate);

		return {
			from: start,
			offset: back - start,
			rate: -rate / (1 + rate),
		};
	});
