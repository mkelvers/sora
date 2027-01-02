import { afterEach, expect, mock, test } from "bun:test";

import { sql } from "drizzle-orm";
import { Logger } from "graphile-worker";

import { db } from "../../database/client";
import { progress } from "../../library/progress/progress";
import { watchlist } from "../../library/watchlist/watchlist";
import { divideSeasons } from "./parts";
import { TwoParts } from "./parts.fixture";

const isFirstViewing = {
	finished: true,
	rewatch: false,
};

afterEach(() => {
	mock.restore();
});

test("gives a season's surplus episodes back to the part after it, with what was watched", async () => {
	const parts = new TwoParts();
	const { next, season, userId } = parts;
	await parts.add();
	await parts.watch(season, 1, true);
	await parts.watch(season, 2, true);
	await parts.watch(season, 3, true);
	await parts.watch(season, 4, false);
	await watchlist.set(userId, season.id, "watching");

	await season.end();

	expect(await season.listed()).toEqual([1, 2]);
	expect(await next.listed()).toEqual([1, 2]);
	expect(await parts.watched(season)).toEqual([
		{
			episode: 1,
			...isFirstViewing,
		},
		{
			episode: 2,
			...isFirstViewing,
		},
	]);
	expect(await parts.watched(next)).toEqual([
		{
			episode: 1,
			...isFirstViewing,
		},
		{
			episode: 2,
			finished: false,
			rewatch: false,
		},
	]);

	const resumed = await progress.continueWatching(userId);

	expect(resumed.map((entry) => [entry.series.id, entry.episode, entry.position_seconds])).toEqual([
		[next.id, 2, 300],
	]);

	const statuses = await watchlist.statuses(userId);

	expect(new Map(statuses.map((entry) => [entry.series_id, entry.status]))).toEqual(
		new Map([
			[season.id, "completed"],
			[next.id, "watching"],
		]),
	);
	expect(await next.isQueued()).toBe(true);
});

test("keeps an episode finished on both pages finished, and a rewatch of it out of the part", async () => {
	const parts = new TwoParts();
	const { next, season } = parts;
	await parts.add();
	await parts.watch(next, 1, true);
	await parts.watch(season, 3, false);
	await parts.watch(season, 4, true);
	await parts.watch(season, 4, false, true);

	await season.end();

	expect(await parts.watched(season)).toEqual([]);
	expect(await parts.watched(next)).toEqual([
		{
			episode: 1,
			...isFirstViewing,
		},
		{
			episode: 2,
			...isFirstViewing,
		},
	]);
});

test("keeps a divided season divided when AniKoto adds to the series", async () => {
	const parts = new TwoParts();
	await parts.add();
	await parts.season.end();

	const units = await parts.refresh(4);

	expect(units.map(({ number }) => number)).toEqual([1, 2]);
});

test("leaves an undivided season whole when its list is read again, for the job to divide", async () => {
	const parts = new TwoParts();
	await parts.add();

	expect(await parts.refresh(4)).toHaveLength(4);
});

test("queues a season that runs on into the next part, until it is divided", async () => {
	// Keep the job on the fixtures, not the development database's catalogue.
	await db.execute(`
		create temporary table provider_episodes
		(like public.provider_episodes including all)
		on commit drop
	`);

	const parts = new TwoParts();
	await parts.add();
	const logger = new Logger(() => mock());

	await divideSeasons({}, { logger });

	expect(await parts.season.isQueued()).toBe(true);
	expect(await parts.next.isQueued()).toBe(false);

	await parts.season.end();
	await db.execute(sql`select graphile_worker.remove_job(${`series:${parts.season.anilistId}`})`);
	await divideSeasons({}, { logger });

	expect(await parts.season.isQueued()).toBe(false);
});
