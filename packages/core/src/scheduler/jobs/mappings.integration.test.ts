import { expect, mock, test } from "bun:test";

import { eq, sql } from "drizzle-orm";
import { Logger } from "graphile-worker";

import { db } from "../../database/client";
import { anikotoSeries, providerEpisodes, providerMapping } from "../../database/schema/playback";
import { series } from "../../database/schema/series";
import { series as anikoto } from "../../playback/providers/anikoto-catalog.fixture";
import { rematchOutdated } from "./mappings";

test("an entry matched to another anime's AniKoto series loses its episodes and is laid out again", async () => {
	const anilistId = 1_900_000_000 + Math.floor(Math.random() * 100_000_000);

	// Keep the queries on the fixtures, not the development database's mappings.
	await db.execute(`
		create temporary table tmdb_mapping (like public.tmdb_mapping including all) on commit drop
	`);
	await db.execute(`
		create temporary table provider_mapping (like public.provider_mapping including all) on commit drop
	`);
	await db.execute(`
		create temporary table anikoto_series (like public.anikoto_series including all) on commit drop
	`);

	await db.insert(series).values({
		anilistId,
		id: `misfiled-${anilistId}`,
		key: `anilist:${anilistId}`,
		kind: "standalone",
		laidOutAt: new Date(0),
		title: "Flanders no Inu",
	});
	await db.insert(anikotoSeries).values(
		anikoto({
			anikotoId: 1869,
			anilistId: 1663,
			title: "3000 Leagues in Search of Mother",
		}),
	);
	await db.insert(providerMapping).values({
		anilistId,
		method: "title",
		provider: "anikoto",
		providerMediaId: "1869",
		resolvedAt: new Date(),
	});
	await db.insert(providerEpisodes).values({
		anilistId,
		fetchedAt: new Date(),
		provider: "anikoto",
		units: [],
	});

	await rematchOutdated(null, {
		logger: new Logger(() => mock()),
	});

	const jobs = await db.execute(sql`
		select task_identifier from graphile_worker.jobs where key = ${`series:${anilistId}`}
	`);

	expect([...jobs]).toEqual([
		{
			task_identifier: "store-series",
		},
	]);
	expect(await db.$count(providerEpisodes, eq(providerEpisodes.anilistId, anilistId))).toBe(0);
});
