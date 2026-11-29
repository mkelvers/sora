import { beforeEach, expect, test } from "bun:test";

import { asc, eq } from "drizzle-orm";

import { db } from "../database/client";
import { tmdbMapping } from "../database/schema/series";
import { mappings, matchingVersion } from "./mapping";

beforeEach(async () => {
	// Keep the queries on the fixtures, not the development database's mappings.
	await db.execute(`
		create temporary table tmdb_mapping
		(like public.tmdb_mapping including all)
		on commit drop
	`);
});

test("expireOutdated marks outdated mappings in batches, lowest ID first, and keeps their episodes", async () => {
	const resolvedAt = new Date("2026-09-27T16:04:49Z");

	const episodes = [
		{
			anilistEpisode: 1,
			episodeNumber: 3,
			seasonNumber: 0,
		},
	];

	const fixtures = [
		[3, 1, resolvedAt],
		[1, 1, resolvedAt],
		[2, matchingVersion, resolvedAt],
		[4, 1, new Date(0)],
	] as const;

	await db.insert(tmdbMapping).values(
		fixtures.map(([anilistId, version, at]) => ({
			anilistId,
			episodes,
			mediaType: "tv" as const,
			resolvedAt: at,
			tmdbId: 82_684,
			version,
		})),
	);

	expect(await mappings.expireOutdated(1)).toEqual([1]);
	expect(await mappings.expireOutdated(10)).toEqual([3]);
	expect(await mappings.expireOutdated(10)).toEqual([]);

	const rows = await db
		.select({
			anilistId: tmdbMapping.anilistId,
			resolvedAt: tmdbMapping.resolvedAt,
		})
		.from(tmdbMapping)
		.orderBy(asc(tmdbMapping.anilistId));

	expect(rows.map((row) => [row.anilistId, row.resolvedAt.getTime()])).toEqual([
		[1, 0],
		[2, resolvedAt.getTime()],
		[3, 0],
		[4, 0],
	]);

	const [first] = await db.select().from(tmdbMapping).where(eq(tmdbMapping.anilistId, 1));

	expect(first?.episodes).toEqual(episodes);
});
