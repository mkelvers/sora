import { afterEach, expect, mock, setSystemTime, test } from "bun:test";

import { minute } from "@sora/shared";
import { eq } from "drizzle-orm";

import { db } from "../../database/client";
import { animeSearch } from "../../database/schema/catalog";
import { series } from "../../database/schema/series";
import { Airing } from "./airing.fixture";

afterEach(() => {
	mock.restore();
	setSystemTime();
});

test("lays a series out again when it changed while the layout before ran", async () => {
	let queuedAt = new Date();

	const airing = new Airing();
	await airing.add([1]);
	await airing.startLayouts(async () => {
		await airing.turn("FINISHED");
		await airing.carry([1, 2]);
		queuedAt = new Date();
	});

	await airing.layOut(queuedAt);
	await airing.layOut(queuedAt);

	expect(await airing.stored()).toEqual({
		episodes: 2,
		status: "FINISHED",
	});
});

test("completes a series that ended while the layout before ran", async () => {
	let queuedAt = new Date();

	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.startLayouts(async () => {
		await airing.turn("FINISHED");
		queuedAt = new Date();
	});

	await airing.finish(1);
	await airing.finish(2);
	await airing.layOut(queuedAt);
	expect(await airing.status()).toBe("watching");

	await airing.layOut(queuedAt);

	expect(await airing.status()).toBe("completed");
});

test("keeps a newer layout when an older one saves after it", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.startLayouts(async () => {
		await airing.turn("FINISHED");
		await airing.carry([1, 2]);
		await airing.layOut(new Date());
	});

	await airing.layOut(new Date());

	expect(await airing.stored()).toEqual({
		episodes: 2,
		status: "FINISHED",
	});
});

test("completes a series whose ending an older layout saves after", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.startLayouts(async () => {
		await airing.turn("FINISHED");
		await airing.layOut(new Date());
	});

	await airing.finish(1);
	await airing.finish(2);
	await airing.layOut(new Date());

	expect(await airing.status()).toBe("completed");
	expect(await airing.stored()).toMatchObject({
		status: "FINISHED",
	});
});

test("lays a new series out once when it is queued again during its first layout", async () => {
	const airing = new Airing();
	await airing.add([1]);
	const airings = await airing.startLayouts(() => Promise.resolve());
	const storedAt = Date.now();
	await db.delete(series).where(eq(series.id, airing.id));

	setSystemTime(new Date(storedAt - 2 * minute));
	await airing.layOut(new Date(storedAt - 3 * minute));
	setSystemTime();
	await airing.layOut(new Date(storedAt - minute));

	expect(airings).toHaveBeenCalledTimes(1);
});

test("lays a series out with the title the search index has, not the one stored with its anime", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.startLayouts(() => Promise.resolve());

	await db.insert(animeSearch).values({
		anilistId: airing.anilistId,
		english: "Airing in English",
		genres: [],
		isAdult: false,
		popularity: 1,
		searchText: "airing in english",
		synonyms: [],
		trending: 0,
		updatedAt: new Date(),
	});

	await airing.layOut(new Date());

	const [laidOut] = await db.select().from(series).where(eq(series.id, airing.id));

	expect(laidOut?.title).toBe("Airing in English");
});
