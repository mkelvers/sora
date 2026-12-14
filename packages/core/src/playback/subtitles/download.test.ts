import { describe, expect, test } from "bun:test";

import { restAfter } from "./download";

describe("restAfter", () => {
	test("keeps a large segment to 1.5 MB a second", () => {
		// 4.5 MB at 1.5 MB/s takes three seconds; it arrived in half of one.
		expect(restAfter(4_500_000, 500)).toBe(2500);
	});

	test("keeps small segments two seconds apart", () => {
		expect(restAfter(100_000, 50)).toBe(1950);
	});

	test("does not rest after a segment that took longer than the cap allows", () => {
		expect(restAfter(1_500_000, 2500)).toBe(0);
		expect(restAfter(4_500_000, 3500)).toBe(0);
	});
});
