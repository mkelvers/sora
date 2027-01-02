import { beforeAll, describe, expect, test } from "bun:test";

import { day, defined } from "@sora/shared";
import { and, eq } from "drizzle-orm";

import { addProfiles } from "../../../test/fixtures";
import { db } from "../../database/client";
import { anime } from "../../database/schema/catalog";
import { episodeProgress, seriesState } from "../../database/schema/library";
import { episodeDub } from "../../database/schema/playback";
import { series, titleEpisode, titleRelation } from "../../database/schema/series";
import { preferences } from "../preferences/preferences";
import { notifications } from "./notifications";

describe("notifications across seasons", () => {
	const profile = `notification-test-${crypto.randomUUID()}`;
	const now = new Date();
	const followedAt = new Date(now.getTime() - 10 * day);
	const releasedAt = new Date(now.getTime() - day);
	const first = `${profile}-1`;
	const second = `${profile}-2`;
	const third = `${profile}-3`;
	const spinOff = `${profile}-spin-off`;
	const ids = [first, second, third, spinOff];
	let anilistIds: number[] = [];

	beforeAll(async () => {
		await addProfiles(profile);

		// Keep synthetic AniList IDs outside the real catalog's positive IDs.
		const base = -Math.floor(Math.random() * 100_000_000) - 1;
		anilistIds = ids.map((_, index) => base - index);
		await db.insert(series).values(
			ids.map((id, index) => ({
				anilistId: defined(anilistIds[index]),
				id,
				key: `anilist:${anilistIds[index]}`,
				kind: "standalone" as const,
				laidOutAt: now,
				title: `Notification test ${index}`,
			})),
		);
		await db.insert(titleRelation).values([
			{
				anilistId: defined(anilistIds[1]),
				position: 0,
				relation: "SEQUEL",
				seriesId: first,
			},
			{
				anilistId: defined(anilistIds[1]),
				position: 0,
				relation: "PREQUEL",
				seriesId: third,
			},
			{
				anilistId: defined(anilistIds[3]),
				position: 1,
				relation: "SIDE_STORY",
				seriesId: first,
			},
		]);
		await db.insert(titleEpisode).values([
			{
				airedAt: new Date(now.getTime() - 40 * day),
				number: 1,
				seriesId: first,
			},
			{
				airedAt: new Date(now.getTime() - 5 * day),
				number: 1,
				seriesId: second,
			},
			{
				airedAt: releasedAt,
				number: 2,
				seriesId: second,
			},
			{
				airedAt: releasedAt,
				number: 2,
				seriesId: third,
			},
			{
				airedAt: releasedAt,
				number: 1,
				seriesId: spinOff,
			},
		]);
		await db.insert(episodeDub).values({
			anilistId: defined(anilistIds[1]),
			episode: 2,
			releasedAt,
		});
	});

	test("one watched episode follows later episodes and dubs without a watchlist entry", async () => {
		await db.insert(episodeProgress).values({
			durationSeconds: 1440,
			episode: 1,
			finished: true,
			positionSeconds: 1440,
			seriesId: first,
			userId: profile,
			watchedAt: followedAt,
		});
		const result = await notifications.list(profile, {}, now);
		expect(result.items.map((item) => item.id).toSorted()).toEqual(
			[`${second}:1`, `${second}:2`, `${second}:2:dub`, `${third}:2`].toSorted(),
		);
		expect(await db.select().from(seriesState).where(eq(seriesState.userId, profile))).toEqual([]);
	});

	test("a completed first season follows all releases in unsaved later seasons", async () => {
		await db.insert(seriesState).values({
			addedAt: followedAt,
			seriesId: first,
			status: "completed",
			statusChangedAt: followedAt,
			userId: profile,
		});
		const result = await notifications.list(profile, {}, now);
		expect(result.items.some((item) => item.id === `${second}:2`)).toBe(true);
		expect(result.items.some((item) => item.id === `${second}:2:dub`)).toBe(true);
		expect(result.items.some((item) => item.series.id === spinOff)).toBe(false);
	});

	test("a recent dub of an old episode still uses the full episode inventory", async () => {
		await db.insert(seriesState).values({
			addedAt: followedAt,
			seriesId: first,
			status: "completed",
			statusChangedAt: followedAt,
			userId: profile,
		});
		await db.insert(episodeDub).values({
			anilistId: defined(anilistIds[0]),
			episode: 1,
			releasedAt,
		});
		const result = await notifications.list(profile, {}, now);
		const dubbed = result.items.find((item) => item.id === `${first}:1:dub`);
		expect(dubbed?.series.episode_count).toBe(1);
		expect(dubbed?.first_episode).toBe(1);
	});

	test("partial playback follows the show even after a later watchlist addition", async () => {
		await db.insert(episodeProgress).values({
			durationSeconds: 1440,
			episode: 1,
			finished: false,
			positionSeconds: 120,
			seriesId: first,
			userId: profile,
			watchedAt: followedAt,
		});
		await db.insert(seriesState).values({
			addedAt: now,
			seriesId: first,
			status: "watching",
			statusChangedAt: now,
			userId: profile,
		});
		const listed = await notifications.list(profile, {}, now);
		expect(listed.items.some((item) => item.id === `${second}:2`)).toBe(true);
	});

	test("a later watchlist addition keeps the earlier follow cutoff for its season", async () => {
		await db.insert(seriesState).values([
			{
				addedAt: followedAt,
				seriesId: first,
				status: "watching",
				statusChangedAt: followedAt,
				userId: profile,
			},
			{
				addedAt: now,
				seriesId: second,
				status: "plan_to_watch",
				statusChangedAt: now,
				userId: profile,
			},
		]);
		const listed = await notifications.list(profile, {}, now);
		expect(listed.items.some((item) => item.id === `${second}:2`)).toBe(true);
	});

	test("dropping a watched entry prevents it from starting a follow", async () => {
		await db.insert(episodeProgress).values({
			durationSeconds: 1440,
			episode: 1,
			finished: true,
			positionSeconds: 1440,
			seriesId: first,
			userId: profile,
			watchedAt: followedAt,
		});
		await db.insert(seriesState).values({
			addedAt: followedAt,
			seriesId: first,
			status: "dropped",
			statusChangedAt: now,
			userId: profile,
		});
		expect(await notifications.list(profile, {}, now)).toEqual({
			items: [],
			unread: 0,
		});
	});

	test("a dropped sequel is excluded while other connected seasons remain followed", async () => {
		await db.insert(seriesState).values([
			{
				addedAt: followedAt,
				seriesId: first,
				status: "completed",
				statusChangedAt: followedAt,
				userId: profile,
			},
			{
				addedAt: followedAt,
				seriesId: second,
				status: "dropped",
				statusChangedAt: now,
				userId: profile,
			},
		]);
		const result = await notifications.list(profile, {}, now);
		expect(result.items.map((item) => item.id)).toEqual([`${third}:2`]);
	});

	const completeFirst = async () => {
		await db.insert(seriesState).values({
			addedAt: followedAt,
			seriesId: first,
			status: "completed",
			statusChangedAt: followedAt,
			userId: profile,
		});
	};

	test("hiding spoilers leaves out the title and still of an episode", async () => {
		await completeFirst();
		const stillUrl = "https://image.tmdb.org/t/p/original/still.jpg";
		await db
			.update(titleEpisode)
			.set({
				stillUrl,
				title: "The Hero",
			})
			.where(and(eq(titleEpisode.seriesId, second), eq(titleEpisode.number, 2)));

		const shown = await notifications.list(profile, {}, now);
		expect(shown.items.find((item) => item.id === `${second}:2`)).toMatchObject({
			episode_title: "The Hero",
			message:
				'Episode 2, "The Hero", is now available to watch. You can find it in the episode list on the season\'s page.',
			still_url: stillUrl,
		});

		await preferences.updateProfile(profile, {
			hide_spoilers: true,
		});

		const hidden = await notifications.list(profile, {}, now);
		expect(hidden.items.find((item) => item.id === `${second}:2`)).toMatchObject({
			episode_title: null,
			message:
				"Episode 2 is now available to watch. You can find it in the episode list on the season's page.",
			still_url: null,
		});
	});

	const backdropUrl = "https://image.tmdb.org/t/p/original/backdrop.jpg";
	const episodeStill = "https://image.tmdb.org/t/p/original/still.jpg";

	test("an episode without a still leaves the picture to its title's backdrop", async () => {
		await completeFirst();
		await db.update(series).set({ backdropUrl }).where(eq(series.id, second));

		const result = await notifications.list(profile, {}, now);
		expect(result.items.find((item) => item.id === `${second}:2`)).toMatchObject({
			series: {
				backdrop_url: backdropUrl,
			},
			still_url: null,
		});
	});

	test("a film shows its backdrop, and its still only without one", async () => {
		await completeFirst();
		await db.update(series).set({ kind: "movie" }).where(eq(series.id, second));
		await db
			.update(titleEpisode)
			.set({ stillUrl: episodeStill })
			.where(and(eq(titleEpisode.seriesId, second), eq(titleEpisode.number, 2)));

		const stillOf = async () => {
			const { items } = await notifications.list(profile, {}, now);

			return items.find((item) => item.id === `${second}:2:dub`)?.still_url;
		};

		expect(await stillOf()).toBe(episodeStill);

		await db.update(series).set({ backdropUrl }).where(eq(series.id, second));
		expect(await stillOf()).toBe(backdropUrl);
	});

	/** Stores an announced season after `third` and returns its ID. */
	const announce = async (storedAt: Date): Promise<string> => {
		const announced = `${profile}-announced`;
		const anilistId = defined(anilistIds.at(-1)) - 1;
		await db.insert(series).values({
			anilistId,
			createdAt: storedAt,
			id: announced,
			key: `anilist:${anilistId}`,
			kind: "standalone",
			laidOutAt: storedAt,
			startDate: "2027-04",
			status: "NOT_YET_RELEASED",
			title: "Notification test announced",
		});
		await db.insert(titleRelation).values({
			anilistId: defined(anilistIds[2]),
			position: 0,
			relation: "PREQUEL",
			seriesId: announced,
		});

		return announced;
	};

	test("an announced sequel notifies until it starts", async () => {
		await completeFirst();
		const announced = await announce(releasedAt);
		const result = await notifications.list(profile, {}, now);
		expect(result.items.find((item) => item.series.id === announced)).toMatchObject({
			first_episode: null,
			id: `${announced}:announced`,
			kind: "announced",
			last_episode: null,
			message: "A new season has been announced. It is set to start in April 2027.",
			released_at: releasedAt.toISOString(),
			unread: true,
		});

		await db.update(series).set({ status: "RELEASING" }).where(eq(series.id, announced));
		const started = await notifications.list(profile, {}, now);
		expect(started.items.some((item) => item.kind === "announced")).toBe(false);
	});

	test("an announcement stored before the follow does not notify", async () => {
		await completeFirst();
		await announce(new Date(followedAt.getTime() - day));
		const result = await notifications.list(profile, {}, now);
		expect(result.items.some((item) => item.kind === "announced")).toBe(false);
	});

	test("an announcement of a saved title does not notify", async () => {
		await completeFirst();
		const announced = await announce(releasedAt);
		await db.insert(seriesState).values({
			addedAt: now,
			seriesId: announced,
			status: "plan_to_watch",
			statusChangedAt: now,
			userId: profile,
		});
		const result = await notifications.list(profile, {}, now);
		expect(result.items.some((item) => item.kind === "announced")).toBe(false);
	});

	test("an unread notification older than the limit is listed until it is read", async () => {
		await completeFirst();
		const unread = `${second}:1`;
		await notifications.markRead(profile, [`${second}:2`, `${second}:2:dub`, `${third}:2`]);

		const before = await notifications.list(profile, { limit: 1 }, now);
		expect(before.items.map((item) => item.id)).toEqual([unread]);
		expect(before.unread).toBe(1);

		await notifications.markRead(profile, [unread]);
		const after = await notifications.list(profile, { limit: 1 }, now);
		expect(after.items.map((item) => item.unread)).toEqual([false]);
		expect(after.unread).toBe(0);
	});

	test("unread notifications come first, and both they and the read ones newest first", async () => {
		await completeFirst();
		await notifications.markRead(profile, [`${second}:2:dub`, `${third}:2`]);
		const result = await notifications.list(profile, {}, now);
		expect(result.items.map((item) => item.id)).toEqual([
			`${second}:2`,
			`${second}:1`,
			`${third}:2`,
			`${second}:2:dub`,
		]);
	});

	test("a title whose format is hidden is neither listed nor counted as unread", async () => {
		await completeFirst();
		await db.insert(anime).values({
			anilistId: defined(anilistIds[1]),
			media: {
				averageScore: null,
				bannerImage: null,
				countryOfOrigin: null,
				coverImage: null,
				description: null,
				duration: null,
				endDate: null,
				episodes: 2,
				format: "TV_SHORT",
				genres: [],
				id: defined(anilistIds[1]),
				idMal: null,
				isAdult: false,
				nextAiringEpisode: null,
				popularity: null,
				recommendations: null,
				relations: null,
				season: null,
				seasonYear: null,
				source: null,
				staff: null,
				startDate: null,
				status: "RELEASING",
				studios: null,
				synonyms: [],
				tags: [],
				title: {
					english: "Hidden short title",
					native: null,
					romaji: null,
				},
			},
			refreshedAt: now,
		});
		const result = await notifications.list(profile, {}, now);
		expect(result.items.map((item) => item.id)).toEqual([`${third}:2`]);
		expect(result.unread).toBe(1);
	});

	test("watching after the releases does not notify about older episodes or dubs", async () => {
		await db.insert(episodeProgress).values({
			durationSeconds: 1440,
			episode: 1,
			finished: false,
			positionSeconds: 120,
			seriesId: first,
			userId: profile,
			watchedAt: now,
		});
		expect(await notifications.list(profile, {}, now)).toEqual({
			items: [],
			unread: 0,
		});
	});
});
