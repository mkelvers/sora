import { describe, expect, test } from "bun:test";

import { hour, minute } from "@sora/shared";

import { Occupancy } from "./occupancy";

const limits = {
	concurrency: 2,
	stuckAfterMs: hour,
};

describe("Occupancy", () => {
	test("is stuck once every slot has been taken past the limit", () => {
		const occupancy = new Occupancy(limits, 0);
		occupancy.start("1", "store-series", 0);
		occupancy.start("2", "track-airing", minute);

		expect(occupancy.stuck(hour)).toBeNull();
		expect(occupancy.stuck(hour + 2 * minute)).toBe(
			"has ended no job for 60 minutes with every slot taken: store-series 1, track-airing 2",
		);
	});

	test("is not stuck while a slot is free, however long the other job runs", () => {
		const occupancy = new Occupancy(limits, 0);
		occupancy.start("1", "store-series", 0);

		expect(occupancy.stuck(100 * hour)).toBeNull();
	});

	test("is not stuck while one slot still ends jobs", () => {
		const occupancy = new Occupancy(limits, 0);
		occupancy.start("hung", "store-series", 0);

		for (let run = 1; run <= 10; run += 1) {
			occupancy.start(String(run), "store-series", run * 50 * minute);
			expect(occupancy.stuck((run + 0.9) * 50 * minute)).toBeNull();
			occupancy.end(String(run));
		}
	});

	test("does not count time on hold, and gives the whole limit again after it", () => {
		let isOnHold = true;

		const occupancy = new Occupancy(
			{
				concurrency: 1,
				isOnHold: () => isOnHold,
				stuckAfterMs: hour,
			},
			0,
		);

		occupancy.start("1", "upscale-backdrop", 0);
		expect(occupancy.stuck(72 * hour)).toBeNull();

		isOnHold = false;
		expect(occupancy.stuck(72 * hour + 59 * minute)).toBeNull();
		expect(occupancy.stuck(73 * hour + minute)).toContain("upscale-backdrop 1");
	});
});
