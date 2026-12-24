import { expect, test } from "bun:test";

import { prepareNextFrom, resumePosition, fromPath } from "./address";

test("reads the episode a watch link opens, as the page's parameters name it", () => {
	expect(fromPath("/series/KXBENNV81/watch/2")).toEqual({
		episode: "2",
		seriesId: "KXBENNV81",
	});
	expect(fromPath("/series/KXBENNV81")).toBeUndefined();
	expect(fromPath("/series/KXBENNV81/watch/next")).toBeUndefined();
});

test("resumes an episode in progress, and starts a finished or new one over", () => {
	const progress = {
		duration_seconds: 1420,
		episode: 2,
		finished: false,
		position_seconds: 700,
		series_id: "KXBENNV81",
		watched_at: "2026-12-24T10:00:00Z",
	};

	expect(resumePosition(progress)).toBe(700);
	expect(
		resumePosition({
			...progress,
			finished: true,
		}),
	).toBe(0);
	expect(resumePosition(null)).toBe(0);
});

test("loads the next episode just before the ending song", () => {
	expect(prepareNextFrom(1420, 1300)).toBe(1280);
});

test("loads the next episode two minutes before the end when the ending is unknown", () => {
	expect(prepareNextFrom(1420, undefined)).toBe(1300);
});

test("leaves at least a minute to load after an ending that starts late", () => {
	expect(prepareNextFrom(1420, 1400)).toBe(1360);
});
