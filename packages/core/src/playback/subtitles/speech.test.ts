import { describe, expect, test } from "bun:test";

import { transcriptWords } from "./speech";

describe("transcriptWords", () => {
	test("shares each cue's time among its words by their length", () => {
		expect(
			transcriptWords([
				{
					end: 14,
					start: 10,
					text: "Shall I nullify",
				},
				{
					end: 15,
					start: 14,
					text: "No.",
				},
			]),
		).toEqual([
			{
				end: 11.5,
				start: 10,
				text: "Shall",
			},
			{
				end: 12,
				start: 11.5,
				text: "I",
			},
			{
				end: 14,
				start: 12,
				text: "nullify",
			},
			{
				end: 15,
				start: 14,
				text: "No.",
			},
		]);
	});
});
