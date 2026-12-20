import { expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";
import { Logger } from "graphile-worker";

import { addProfiles } from "../../../test/fixtures";
import { db } from "../../database/client";
import { list, listTitle } from "../../database/schema/library";
import { series } from "../../database/schema/series";
import { loadByIds } from "../../series/entries";
import { storeEntry } from "./series";

test("a title gone from AniList stays only while it is in someone's list", async () => {
	const profile = `gone-entry-${crypto.randomUUID()}`;
	const anilistId = 1_900_000_000 + Math.floor(Math.random() * 100_000_000);

	await addProfiles(profile);
	await db.insert(series).values({
		anilistId,
		id: profile,
		key: `anilist:${anilistId}`,
		kind: "standalone",
		laidOutAt: new Date(0),
		title: "Gone from AniList",
	});
	await db.insert(list).values({
		id: profile,
		name: "Isekai",
		userId: profile,
	});
	await db.insert(listTitle).values({
		listId: profile,
		seriesId: profile,
	});

	// What AniList answers for a deleted entry, remembered so the job asks no one.
	await loadByIds([anilistId], () => Promise.resolve(new Map()));

	const helpers = {
		job: { updated_at: new Date() },
		logger: new Logger(() => mock()),
	};

	const stored = () => db.$count(series, eq(series.id, profile));

	await storeEntry({ anilistId }, helpers);
	expect(await stored()).toBe(1);

	await db.delete(listTitle).where(eq(listTitle.listId, profile));
	await storeEntry({ anilistId }, helpers);
	expect(await stored()).toBe(0);
});
