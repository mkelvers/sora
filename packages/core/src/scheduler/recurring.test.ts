import { expect, test } from "bun:test";

import { hour } from "@sora/shared";

import { recurring } from "./recurring";

test("gives each recurring job a key of its own, and keeps its other options", () => {
	const items = recurring([
		"*/5 * * * * choose-episode-stills ?priority=-1",
		"5 * * * * sync-search-index ?id=search-index-changes&fill=1h&priority=-1",
		"20 2 * * 1 sync-search-index ?id=search-index-full&fill=1w {full:true}",
	]);

	expect(items.map(({ options }) => options.jobKey)).toEqual([
		"recurring:choose-episode-stills",
		"recurring:search-index-changes",
		"recurring:search-index-full",
	]);
	expect(items.map(({ options }) => options.jobKeyMode)).toEqual([
		"preserve_run_at",
		"preserve_run_at",
		"preserve_run_at",
	]);
	expect(items[1]?.options).toMatchObject({
		backfillPeriod: hour,
		priority: -1,
	});
	expect(items[2]?.payload).toEqual({
		full: true,
	});
});
