import { describe, expect, test } from "bun:test";

import { afterPlayback } from "./status";

const finished = {
	finished: true,
	isFinale: false,
	playedThrough: true,
};

const finale = {
	finished: true,
	isFinale: true,
	playedThrough: true,
};

const partway = {
	finished: false,
	isFinale: false,
	playedThrough: true,
};

const skippedAhead = {
	finished: true,
	isFinale: true,
	playedThrough: false,
};

describe("afterPlayback", () => {
	test("makes a planned series watching once an episode is finished", () => {
		expect(afterPlayback("plan_to_watch", finished)).toBe("watching");
	});

	test("makes a series watching as soon as an episode is started", () => {
		expect(afterPlayback("plan_to_watch", partway)).toBe("watching");
		expect(afterPlayback(null, partway)).toBe("watching");
	});

	test("completes a series when its finale is finished", () => {
		expect(afterPlayback("watching", finale)).toBe("completed");
	});

	test("does not complete a series when its finale is finished without the episodes before it", () => {
		expect(afterPlayback("watching", skippedAhead)).toBe("watching");
		expect(afterPlayback("plan_to_watch", skippedAhead)).toBe("watching");
		expect(afterPlayback(null, skippedAhead)).toBe("watching");
	});

	test("adds a series off the watchlist as completed when its finale is finished", () => {
		expect(afterPlayback(null, finale)).toBe("completed");
	});

	test("adds a series off the watchlist as watching when any other episode is finished", () => {
		expect(afterPlayback(null, finished)).toBe("watching");
	});

	test("keeps a completed series completed on a rewatch", () => {
		expect(afterPlayback("completed", finished)).toBe("completed");
		expect(afterPlayback("completed", partway)).toBe("completed");
	});

	test("picks a dropped series back up only when an episode is finished", () => {
		expect(afterPlayback("dropped", finished)).toBe("watching");
		expect(afterPlayback("dropped", partway)).toBe("dropped");
	});
});
