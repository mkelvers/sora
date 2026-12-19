import { describe, expect, test } from "bun:test";

import { loadDetections, saveDetection } from "./store";

describe("saveDetection", () => {
	test("reads back an episode with nothing to skip, also over a span stored before", async () => {
		const key = "store-integration-test";

		await saveDetection(
			key,
			{
				ending: {
					end: 623.8,
					start: 536.9,
				},
				opening: "none",
			},
			3,
		);
		await saveDetection(
			key,
			{
				ending: "none",
				opening: "none",
			},
			3,
		);

		const stored = await loadDetections([key]);

		expect(stored.get(key)?.detection).toEqual({
			ending: "none",
			opening: "none",
		});
	});
});
