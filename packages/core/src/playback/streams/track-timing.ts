import { defined } from "@sora/shared";

import type { Cue } from "../subtitles/vtt";
import { shiftTime } from "./align";
import type { TimelineShift } from "./align";

/** The encode a subtitle track was timed to. */
export type Timeline = "sub" | "dub";

/**
 * Which encode a dub's subtitle track was timed to, from the lines it shares
 * with a sub's track in the same language; `null` when that cannot be told.
 *
 * Providers attach two kinds of dialogue tracks to a dub. Most are copies of
 * the sub's, timed to the sub's encode: Baraou no Souretsu episode 23's dub
 * starts 11 s later than its sub, and its eight tracks still show every line
 * at the sub's time. Others were timed to the dub's own encode, such as Kaiju
 * No. 8 episode 11's, whose lines sit where the dub's picture puts them.
 *
 * A track counts as the sub's when nearly every shared line starts at the very
 * same time, and as the dub's when its lines sit where `shifts` moves the
 * sub's. Lines that occur more than once on the sub, or are too short to tell
 * apart, are not compared.
 *
 * @param shifts - How the sub's timeline maps onto the dub's; `null` when unknown.
 */
export const timedTo = (
	dub: Cue[],
	sub: Cue[],
	shifts: TimelineShift[] | null,
): Timeline | null => {
	/** Shorter lines, such as "What?", recur too often to pair up. */
	const minimumLength = 8;

	/** Fewer shared lines than this tell nothing. */
	const minimumPairs = 20;

	/** How far apart two cues may start and still be one cue copied, in seconds. */
	const sameStart = 0.01;

	/** The share of shared lines that must start at the sub's time for a copy; copies measured 0.95 to 1. */
	const copyShare = 0.8;

	/** How far from the shifted sub's time the median line may start on a track timed to the dub; measured 0.4 s. */
	const dubDistance = 1;

	const starts = new Map<string, number | null>();

	for (const cue of sub) {
		if (cue.text.length < minimumLength) {
			continue;
		}

		// A line said twice cannot tell which of the two a copy is.
		let start: number | null = cue.start;

		const said = cue.text.toLowerCase();

		if (starts.has(said)) {
			start = null;
		}

		starts.set(said, start);
	}

	const pairs = dub.flatMap((cue) => {
		const start = starts.get(cue.text.toLowerCase());

		if (start === undefined || start === null) {
			return [];
		}

		return [
			{
				dub: cue.start,
				sub: start,
			},
		];
	});

	if (pairs.length < minimumPairs) {
		return null;
	}

	const copied = pairs.filter((pair) => Math.abs(pair.dub - pair.sub) < sameStart).length;

	if (copied >= pairs.length * copyShare) {
		return "sub";
	}

	if (!shifts) {
		return null;
	}

	const distances = pairs
		.map((pair) => Math.abs(pair.dub - shiftTime(shifts, pair.sub)))
		.toSorted((left, right) => left - right);

	const median = defined(distances[Math.floor(distances.length / 2)]);

	if (median <= dubDistance) {
		return "dub";
	}

	return null;
};
