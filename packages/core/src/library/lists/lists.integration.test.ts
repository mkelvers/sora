import { beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { profiles } from "../../auth/profiles";
import { db } from "../../database/client";
import { user } from "../../database/schema/auth";
import { list, listTitle, seriesState } from "../../database/schema/library";
import { series } from "../../database/schema/series";
import { watchlist } from "../watchlist/watchlist";
import { lists } from "./lists";

describe("lists", () => {
	const profile = `lists-test-${crypto.randomUUID()}`;
	const stranger = `${profile}-stranger`;
	const eightySix = `${profile}-86`;
	const konosuba = `${profile}-konosuba`;

	beforeEach(async () => {
		await db.insert(series).values(
			[eightySix, konosuba].map((id, index) => ({
				anilistId: -Math.floor(Math.random() * 100_000_000) * 2 - index - 1,
				id,
				key: id,
				kind: "standalone" as const,
				laidOutAt: new Date(),
				status: "FINISHED" as const,
				title: id,
			})),
		);
	});

	test("starts empty and belongs to one profile", async () => {
		const created = await lists.create(profile, {
			name: "Isekai",
		});

		expect(created).toEqual({
			id: created.id,
			name: "Isekai",
			series_ids: [],
		});
		expect(await lists.list(profile)).toEqual([created]);
		expect(await lists.list(stranger)).toEqual([]);
	});

	test("lists the oldest list first", async () => {
		const newer = await lists.create(profile, {
			name: "Isekai",
		});

		const older = await lists.create(profile, {
			name: "Funny",
		});

		await db
			.update(list)
			.set({
				createdAt: new Date("2026-01-01"),
			})
			.where(eq(list.id, older.id));

		expect(await lists.list(profile)).toEqual([older, newer]);
	});

	test("puts an unlisted title on the watchlist as plan to watch", async () => {
		const { id } = await lists.create(profile, {
			name: "Tear breakers",
		});

		await lists.addTitle(profile, id, eightySix);

		expect(await watchlist.statuses(profile)).toEqual([
			{
				series_id: eightySix,
				status: "plan_to_watch",
			},
		]);
		expect(await lists.list(profile)).toEqual([
			{
				id,
				name: "Tear breakers",
				series_ids: [eightySix],
			},
		]);
	});

	test("keeps the status of a title already on the watchlist", async () => {
		await watchlist.set(profile, eightySix, "completed");

		const { id } = await lists.create(profile, {
			name: "Tear breakers",
		});

		await lists.addTitle(profile, id, eightySix);
		await lists.addTitle(profile, id, eightySix);

		expect(await watchlist.statuses(profile)).toEqual([
			{
				series_id: eightySix,
				status: "completed",
			},
		]);
		expect(await lists.list(profile)).toEqual([
			{
				id,
				name: "Tear breakers",
				series_ids: [eightySix],
			},
		]);
	});

	test("creates a list holding its first title", async () => {
		const created = await lists.create(profile, {
			name: "Tear breakers",
			series_id: eightySix,
		});

		expect(created.series_ids).toEqual([eightySix]);
		expect(await lists.list(profile)).toEqual([created]);
		expect(await watchlist.statuses(profile)).toEqual([
			{
				series_id: eightySix,
				status: "plan_to_watch",
			},
		]);
	});

	test("creates nothing when the first title does not exist", async () => {
		await expect(
			lists.create(profile, {
				name: "Tear breakers",
				series_id: "missing",
			}),
		).rejects.toMatchObject({
			code: "SERIES_NOT_FOUND",
		});
		expect(await lists.list(profile)).toEqual([]);
	});

	test("keeps a title in several lists and takes it out of one", async () => {
		const isekai = await lists.create(profile, {
			name: "Isekai",
			series_id: konosuba,
		});

		const funny = await lists.create(profile, {
			name: "Funny",
			series_id: konosuba,
		});

		await lists.removeTitle(profile, isekai.id, konosuba);

		expect(await lists.list(profile)).toEqual(
			expect.arrayContaining([
				{
					...isekai,
					series_ids: [],
				},
				funny,
			]),
		);
		expect(await watchlist.statuses(profile)).toHaveLength(1);
	});

	test("hides a title taken off the watchlist and brings it back with it", async () => {
		const { id } = await lists.create(profile, {
			name: "Tear breakers",
			series_id: eightySix,
		});

		await watchlist.remove(profile, eightySix);

		expect(await lists.list(profile)).toEqual([
			{
				id,
				name: "Tear breakers",
				series_ids: [],
			},
		]);

		await watchlist.set(profile, eightySix, "watching");

		expect(await lists.list(profile)).toEqual([
			{
				id,
				name: "Tear breakers",
				series_ids: [eightySix],
			},
		]);
	});

	test("hides a title dismissed from Continue Watching until it is listed again", async () => {
		const created = await lists.create(profile, {
			name: "Tear breakers",
			series_id: eightySix,
		});

		await db
			.update(seriesState)
			.set({
				dismissedAt: new Date(),
			})
			.where(eq(seriesState.userId, profile));
		await watchlist.remove(profile, eightySix);

		expect(await lists.list(profile)).toEqual([
			{
				...created,
				series_ids: [],
			},
		]);

		await lists.addTitle(profile, created.id, eightySix);

		expect(await lists.list(profile)).toEqual([created]);
		expect(await watchlist.statuses(profile)).toEqual([
			{
				series_id: eightySix,
				status: "plan_to_watch",
			},
		]);
	});

	test("refuses a name the profile already uses, whatever its case", async () => {
		const isekai = await lists.create(profile, {
			name: "Isekai",
		});

		const funny = await lists.create(profile, {
			name: "Funny",
		});

		await expect(
			lists.create(profile, {
				name: "ISEKAI",
				series_id: eightySix,
			}),
		).rejects.toMatchObject({
			code: "LIST_NAME_TAKEN",
		});
		await expect(lists.rename(profile, funny.id, "isekai")).rejects.toMatchObject({
			code: "LIST_NAME_TAKEN",
		});
		expect(await watchlist.statuses(profile)).toEqual([]);

		await lists.create(stranger, {
			name: "Isekai",
		});
		await lists.rename(profile, isekai.id, "ISEKAI");

		expect(await lists.list(profile)).toEqual(
			expect.arrayContaining([
				{
					...isekai,
					name: "ISEKAI",
				},
				funny,
			]),
		);
	});

	test("deletes a list and leaves the watchlist alone", async () => {
		const { id } = await lists.create(profile, {
			name: "Tear breakers",
			series_id: eightySix,
		});

		await lists.remove(profile, id);

		expect(await lists.list(profile)).toEqual([]);
		expect(await watchlist.statuses(profile)).toHaveLength(1);
	});

	test("never touches another profile's list", async () => {
		const created = await lists.create(profile, {
			name: "Tear breakers",
			series_id: eightySix,
		});

		const unknown = {
			code: "LIST_NOT_FOUND",
		};

		await expect(lists.rename(stranger, created.id, "Mine")).rejects.toMatchObject(unknown);
		await expect(lists.remove(stranger, created.id)).rejects.toMatchObject(unknown);
		await expect(lists.addTitle(stranger, created.id, konosuba)).rejects.toMatchObject(unknown);
		await expect(lists.removeTitle(stranger, created.id, eightySix)).rejects.toMatchObject(unknown);

		expect(await lists.list(profile)).toEqual([created]);
		expect(await watchlist.statuses(stranger)).toEqual([]);
	});

	test("goes with its deleted profile", async () => {
		await db.insert(user).values({
			displayUsername: profile,
			email: `${profile}@sora.invalid`,
			id: profile,
			name: "Lists test",
			username: profile,
		});
		await profiles.create(profile, {
			name: "Kept",
		});

		const removed = await profiles.create(profile, {
			name: "Removed",
		});

		const created = await lists.create(removed.id, {
			name: "Isekai",
			series_id: konosuba,
		});

		await profiles.remove(profile, removed.id);

		expect(await lists.list(removed.id)).toEqual([]);
		expect(await db.select().from(listTitle).where(eq(listTitle.listId, created.id))).toEqual([]);
	});
});
