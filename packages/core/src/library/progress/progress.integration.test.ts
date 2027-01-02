import { describe, expect, spyOn, test } from "bun:test";

import { and, eq } from "drizzle-orm";

import { addProfiles } from "../../../test/fixtures";
import { db } from "../../database/client";
import { episodeProgress, seriesState } from "../../database/schema/library";
import { providerEpisodes } from "../../database/schema/playback";
import { series, titleEpisode } from "../../database/schema/series";
import type { ProgressInput, WatchlistStatus } from "../../models/library";
import { titles } from "../../series/queries";
import { lists } from "../lists/lists";
import { watchlist } from "../watchlist/watchlist";
import { progress } from "./progress";

/** One user's first viewing of a series made up for a test. */
class Viewing {
	readonly seriesId = `progress-test-${crypto.randomUUID()}`;
	readonly userId = `${this.seriesId}-user`;
	readonly anilistId = -Math.floor(Math.random() * 1_000_000_000) - 1;

	/** Adds a series with an episode for each of `finished`, watched by the user as it says. */
	async watch(finished: readonly boolean[]) {
		await addProfiles(this.userId);
		await db.insert(series).values({
			anilistId: this.anilistId,
			id: this.seriesId,
			key: this.seriesId,
			kind: "standalone",
			laidOutAt: new Date(),
			status: "FINISHED",
			title: "Watched",
		});
		await db.insert(titleEpisode).values(
			finished.map((_, index) => ({
				number: index + 1,
				seriesId: this.seriesId,
			})),
		);
		await db.insert(episodeProgress).values(
			finished.map((done, index) => {
				let positionSeconds = 100;

				if (done) {
					positionSeconds = 1400;
				}

				return {
					durationSeconds: 1400,
					episode: index + 1,
					finished: done,
					positionSeconds,
					seriesId: this.seriesId,
					userId: this.userId,
				};
			}),
		);
	}

	/** Stores AniKoto's list for the series, which decides the episodes it shows. */
	async carry(numbers: readonly number[]) {
		const units = numbers.map((number) => ({ number }));

		await db
			.insert(providerEpisodes)
			.values({
				anilistId: this.anilistId,
				fetchedAt: new Date(),
				provider: "anikoto",
				units,
			})
			.onConflictDoUpdate({
				set: { units },
				target: [providerEpisodes.anilistId, providerEpisodes.provider],
			});
	}

	save(episode: number, input: ProgressInput) {
		return progress.save(
			this.userId,
			{
				episode,
				seriesId: this.seriesId,
			},
			input,
		);
	}

	unwatch(episode: number) {
		return progress.markUnwatched(this.userId, {
			episode,
			seriesId: this.seriesId,
		});
	}

	async position(episode: number) {
		const found = await progress.get(this.userId, {
			episode,
			seriesId: this.seriesId,
		});

		return found?.position_seconds ?? null;
	}

	rows() {
		return db
			.select({
				episode: episodeProgress.episode,
				finished: episodeProgress.finished,
				positionSeconds: episodeProgress.positionSeconds,
				rewatch: episodeProgress.rewatch,
			})
			.from(episodeProgress)
			.where(
				and(eq(episodeProgress.userId, this.userId), eq(episodeProgress.seriesId, this.seriesId)),
			)
			.orderBy(episodeProgress.rewatch, episodeProgress.episode);
	}

	async rewatchRows() {
		const rows = await this.rows();

		return rows.filter((row) => row.rewatch);
	}

	async status() {
		const [entry] = await watchlist.statuses(this.userId);

		return entry?.status ?? null;
	}

	async rewatchStartedAt() {
		const [state] = await db
			.select({
				rewatchStartedAt: seriesState.rewatchStartedAt,
			})
			.from(seriesState)
			.where(and(eq(seriesState.userId, this.userId), eq(seriesState.seriesId, this.seriesId)));

		return state?.rewatchStartedAt ?? null;
	}
}

describe("completing a series", () => {
	const played = {
		duration_seconds: 1400,
		finished: true,
		position_seconds: 1400,
	};

	test("completes a series when a skipped episode is played after the finale", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false, false]);
		await viewing.save(3, played);
		expect(await viewing.status()).toBe("watching");

		await viewing.save(2, played);

		expect(await viewing.status()).toBe("completed");
	});

	test("completes a series when a skipped episode is marked watched after the finale", async () => {
		const viewing = new Viewing();
		await viewing.watch([false, true, false]);
		await viewing.save(3, played);

		await progress.markWatched(viewing.userId, viewing.seriesId, 1);

		expect(await viewing.status()).toBe("completed");
	});

	test("completes a series without the stored episodes AniKoto never carried", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false, false, false]);
		await viewing.carry([1, 3]);

		await viewing.save(3, played);

		expect(await viewing.status()).toBe("completed");
	});

	test("leaves a series that is still airing watching when every listed episode is finished", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false, true]);
		await db.update(series).set({ status: "RELEASING" }).where(eq(series.id, viewing.seriesId));

		await viewing.save(2, played);

		expect(await viewing.status()).toBe("watching");
	});

	test("completes a series set to watching for a rewatch only at its finale", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "watching");
		await progress.rewatch(viewing.userId, viewing.seriesId);

		await viewing.save(1, played);
		expect(await viewing.status()).toBe("watching");

		await viewing.save(3, played);
		expect(await viewing.status()).toBe("completed");
	});
});

describe("marking episodes unwatched", () => {
	test("plans a completed series again when the whole season is marked unwatched", async () => {
		const viewing = new Viewing();
		await viewing.watch([false, false]);
		await progress.markWatched(viewing.userId, viewing.seriesId);
		expect(await viewing.status()).toBe("completed");

		await progress.remove(viewing.userId, viewing.seriesId);

		expect(await viewing.status()).toBe("plan_to_watch");
		const found = await progress.series(viewing.userId, viewing.seriesId);
		expect(found.finished).toBe(false);
		expect(found.next).toBeNull();
	});

	test("plans a completed series again once its last watched episode is marked unwatched", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await viewing.unwatch(1);
		expect(await viewing.status()).toBe("completed");

		await viewing.unwatch(2);
		expect(await viewing.status()).toBe("plan_to_watch");
	});

	test("plans a watching series again once nothing of it is watched", async () => {
		const season = new Viewing();
		await season.watch([true, false]);
		await watchlist.set(season.userId, season.seriesId, "watching");
		const single = new Viewing();
		await single.watch([true, false]);
		await watchlist.set(single.userId, single.seriesId, "watching");

		await progress.remove(season.userId, season.seriesId);
		await single.unwatch(1);
		await single.unwatch(2);

		expect(await season.status()).toBe("plan_to_watch");
		expect(await single.status()).toBe("plan_to_watch");
	});

	test.each(["completed", "watching"] as const)(
		"makes a %s series with only part of an episode played watching",
		async (status) => {
			const viewing = new Viewing();
			await viewing.watch([true, false]);
			await watchlist.set(viewing.userId, viewing.seriesId, status);

			await viewing.unwatch(1);

			expect(await viewing.status()).toBe("watching");
		},
	);

	test.each([null, "dropped", "plan_to_watch"] as const)(
		"leaves a series with status %p as it was",
		async (status) => {
			const season = new Viewing();
			await season.watch([true, true]);
			const single = new Viewing();
			await single.watch([true, true]);

			if (status) {
				await watchlist.set(season.userId, season.seriesId, status);
				await watchlist.set(single.userId, single.seriesId, status);
			}

			await progress.remove(season.userId, season.seriesId);
			await single.unwatch(1);
			await single.unwatch(2);

			expect(await season.status()).toBe(status);
			expect(await single.status()).toBe(status);
		},
	);

	test("keeps the series' added date and custom lists", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");
		const addedAt = new Date("2026-08-20T17:43:26.059Z");
		await db
			.update(seriesState)
			.set({ addedAt })
			.where(
				and(eq(seriesState.userId, viewing.userId), eq(seriesState.seriesId, viewing.seriesId)),
			);
		await lists.create(viewing.userId, {
			name: "Favourites",
			series_id: viewing.seriesId,
		});

		await progress.remove(viewing.userId, viewing.seriesId);

		const [state] = await db
			.select({
				addedAt: seriesState.addedAt,
				status: seriesState.status,
			})
			.from(seriesState)
			.where(
				and(eq(seriesState.userId, viewing.userId), eq(seriesState.seriesId, viewing.seriesId)),
			);

		expect(state).toEqual({
			addedAt,
			status: "plan_to_watch",
		});
		const [kept] = await lists.list(viewing.userId);
		expect(kept?.series_ids).toEqual([viewing.seriesId]);
	});

	test("counts only the episodes a series lists, not one AniKoto never carried", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await viewing.carry([1]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await viewing.unwatch(1);

		expect(await viewing.status()).toBe("plan_to_watch");
	});

	test("leaves the status alone when an episode of a rewatch is marked unwatched", async () => {
		const viewing = new Viewing();
		await viewing.watch([false, false]);
		await progress.remove(viewing.userId, viewing.seriesId);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");
		await progress.rewatch(viewing.userId, viewing.seriesId);
		await progress.markWatched(viewing.userId, viewing.seriesId, 1);

		await viewing.unwatch(1);

		expect(await viewing.status()).toBe("completed");
	});

	test("plans a series again when the whole season is marked unwatched during a rewatch", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");
		await progress.rewatch(viewing.userId, viewing.seriesId);

		await progress.remove(viewing.userId, viewing.seriesId);

		expect(await viewing.status()).toBe("plan_to_watch");
		expect(await viewing.rewatchStartedAt()).toBeNull();
	});
});

describe("an episode AniKoto adds to a series", () => {
	test("puts the series back to watching when only it is left", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [1, 2, 3],
			total: 3,
		});

		expect(await viewing.status()).toBe("watching");
	});

	test("leaves the series completed when the user finished it elsewhere", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [1, 2, 3],
			total: 3,
		});

		expect(await viewing.status()).toBe("completed");
	});

	test("leaves the series completed when the user skipped an earlier one", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [1, 2, 3],
			total: 3,
		});

		expect(await viewing.status()).toBe("completed");
	});

	test("leaves the series completed when it is a special between two others", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [0, 1, 1.5, 2],
			total: 3,
		});

		expect(await viewing.status()).toBe("completed");
	});

	test("leaves the series completed when AniKoto carried nothing before", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [],
			now: [1, 2, 3],
			total: 3,
		});

		expect(await viewing.status()).toBe("completed");
	});

	test("leaves a dropped series dropped", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "dropped");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [1, 2, 3],
			total: 3,
		});

		expect(await viewing.status()).toBe("dropped");
	});

	test("ignores a sequel's episodes filed after the series' own", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [1, 2, 3],
			total: 2,
		});

		expect(await viewing.status()).toBe("completed");
	});

	test("puts the series back to watching when AniList does not know how many there are", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [1, 2, 3],
			total: null,
		});

		expect(await viewing.status()).toBe("watching");
	});

	test("counts an episode AniKoto lists twice before the new one once", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2, 2],
			now: [1, 2, 2, 3],
			total: 3,
		});

		expect(await viewing.status()).toBe("watching");
	});

	test("counts a finished episode AniKoto adds twice once", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [1, 2, 3, 3],
			total: 3,
		});

		expect(await viewing.status()).toBe("completed");
	});

	test("completes the series again once it is finished", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, false]);
		await viewing.carry([1, 2]);
		await viewing.save(2, {
			duration_seconds: 1400,
			finished: true,
			position_seconds: 1400,
		});
		expect(await viewing.status()).toBe("completed");

		await viewing.carry([1, 2, 3]);
		await watchlist.followRelease(viewing.anilistId, {
			before: [1, 2],
			now: [1, 2, 3],
			total: 3,
		});
		expect(await viewing.status()).toBe("watching");

		await viewing.save(3, {
			duration_seconds: 1400,
			finished: true,
			position_seconds: 1400,
		});

		expect(await viewing.status()).toBe("completed");
	});
});

describe("requests at the same moment", () => {
	const played = {
		duration_seconds: 1400,
		finished: true,
		position_seconds: 1400,
	};

	const partway = {
		duration_seconds: 1400,
		finished: false,
		position_seconds: 10,
	};

	test.each([null, "plan_to_watch", "dropped"] as const)(
		"keeps a series completed by another request, from %p",
		async (status) => {
			const viewing = new Viewing();
			await viewing.watch([true, false, false]);

			if (status) {
				await watchlist.set(viewing.userId, viewing.seriesId, status);
			}

			// Between the first request's decision and its write.
			const original = titles.assertExists;

			using overtaken = spyOn(titles, "assertExists").mockImplementationOnce(async (id) => {
				await viewing.save(3, played);
				await original(id);
			});

			await viewing.save(2, played);

			expect(overtaken).toHaveBeenCalled();
			expect(await viewing.status()).toBe("completed");
		},
	);

	test.each(["completed", "dropped"] as const satisfies WatchlistStatus[])(
		"keeps %s the user sets while part of an episode is saved",
		async (status) => {
			const viewing = new Viewing();
			await viewing.watch([false, false]);

			const original = titles.assertExists;

			using overtaken = spyOn(titles, "assertExists").mockImplementationOnce(async (id) => {
				await watchlist.set(viewing.userId, viewing.seriesId, status);
				await original(id);
			});

			await viewing.save(1, partway);

			expect(overtaken).toHaveBeenCalled();
			expect(await viewing.status()).toBe(status);
		},
	);

	test("completes a series another request just made watching", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, false]);

		const original = titles.assertExists;

		using overtaken = spyOn(titles, "assertExists").mockImplementationOnce(async (id) => {
			await watchlist.set(viewing.userId, viewing.seriesId, "watching");
			await original(id);
		});

		await viewing.save(3, played);

		expect(overtaken).toHaveBeenCalled();
		expect(await viewing.status()).toBe("completed");
	});

	test("completes a series when a rewatch starts while its last episode left is saved", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false, true]);

		const original = watchlist.followPlayback;

		using overtaken = spyOn(watchlist, "followPlayback").mockImplementationOnce(async (...args) => {
			await progress.rewatch(viewing.userId, viewing.seriesId);
			await original(...args);
		});

		await viewing.save(2, played);

		expect(overtaken).toHaveBeenCalled();
		expect(await viewing.status()).toBe("completed");
	});

	test("keeps a rewatch that starts while the finale of the first viewing is saved", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false]);

		const original = watchlist.followPlayback;

		using overtaken = spyOn(watchlist, "followPlayback").mockImplementationOnce(async (...args) => {
			await progress.rewatch(viewing.userId, viewing.seriesId);
			await original(...args);
		});

		await viewing.save(2, played);

		expect(overtaken).toHaveBeenCalled();
		expect(await viewing.rewatchStartedAt()).not.toBeNull();
	});
});

describe("progress.series", () => {
	test("offers a skipped episode once nothing is left after the last one played", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false, true]);

		const { next } = await progress.series(viewing.userId, viewing.seriesId);

		expect(next).toEqual({
			duration_seconds: 1400,
			episode: 2,
			position_seconds: 100,
		});
	});

	test("counts only the episodes a series lists, not one AniKoto never carried", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, true, false]);
		await viewing.carry([1, 3, 4]);

		const found = await progress.series(viewing.userId, viewing.seriesId);

		expect(found.episodes.map(({ episode }) => episode).toSorted()).toEqual([1, 3, 4]);
		expect(found.finished).toBe(false);
		expect(found.next?.episode).toBe(4);
	});

	test("offers no skipped episode of a series the user marked completed", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false, true]);
		await watchlist.set(viewing.userId, viewing.seriesId, "completed");

		const { next } = await progress.series(viewing.userId, viewing.seriesId);

		expect(next).toBeNull();
	});
});

describe("progress.continueWatching", () => {
	test("keeps a series with a listed episode left, whatever unlisted ones are finished", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, true, false]);
		await viewing.carry([1, 3, 4]);

		const [entry] = await progress.continueWatching(viewing.userId);

		expect(entry?.episode).toBe(4);
	});
});

describe("progress.save", () => {
	test("keeps an episode finished that the user first watched during a rewatch", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, false]);
		await progress.rewatch(viewing.userId, viewing.seriesId);

		await viewing.save(3, {
			duration_seconds: 1400,
			finished: true,
			position_seconds: 1400,
		});

		expect(await viewing.rewatchStartedAt()).toBeNull();
		expect(await viewing.position(3)).toBe(1400);
	});

	test("lists a series as watching when the user stops partway into an episode", async () => {
		const viewing = new Viewing();
		await viewing.watch([false, false]);

		await viewing.save(1, {
			duration_seconds: 1400,
			finished: false,
			position_seconds: 10,
		});

		expect(await viewing.status()).toBe("watching");
	});

	test("lists a removed series again when the user replays part of a finished episode", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false]);
		await watchlist.set(viewing.userId, viewing.seriesId, "watching");
		await watchlist.remove(viewing.userId, viewing.seriesId);

		await viewing.save(1, {
			duration_seconds: 1400,
			finished: false,
			position_seconds: 10,
		});

		expect(await viewing.status()).toBe("watching");
	});

	test("lists nothing when the user opens an episode without playing it", async () => {
		const viewing = new Viewing();
		await viewing.watch([false, false]);

		await viewing.save(1, {
			duration_seconds: 1400,
			finished: false,
			position_seconds: 0,
		});

		expect(await viewing.status()).toBeNull();
	});

	test("starts a rewatch when the user stops partway into an episode of a series they finished, as for the Slime OADs", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);

		const saved = await viewing.save(1, {
			duration_seconds: 1400,
			finished: false,
			position_seconds: 600,
		});

		expect(saved?.position_seconds).toBe(600);
		expect(await viewing.rewatchStartedAt()).not.toBeNull();
		expect(await viewing.rows()).toEqual([
			{
				episode: 1,
				finished: true,
				positionSeconds: 1400,
				rewatch: false,
			},
			{
				episode: 2,
				finished: true,
				positionSeconds: 1400,
				rewatch: false,
			},
			{
				episode: 1,
				finished: false,
				positionSeconds: 600,
				rewatch: true,
			},
		]);
		expect(await viewing.position(1)).toBe(600);
	});

	test("starts no rewatch while a listed episode is unwatched, whatever unlisted ones are finished", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true, true, false]);
		await viewing.carry([1, 3, 4]);

		await viewing.save(4, {
			duration_seconds: 1400,
			finished: false,
			position_seconds: 600,
		});

		expect(await viewing.rewatchStartedAt()).toBeNull();
		expect(await viewing.position(4)).toBe(600);
	});

	test("leaves a finished episode as it was when the user has not finished the series", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, false]);

		const saved = await viewing.save(1, {
			duration_seconds: 1400,
			finished: false,
			position_seconds: 600,
		});

		expect(saved?.finished).toBe(true);
		expect(await viewing.rewatchStartedAt()).toBeNull();
		expect(await viewing.rewatchRows()).toEqual([]);
	});

	test("starts no rewatch when the user plays an episode of a series they finished to its end again", async () => {
		const viewing = new Viewing();
		await viewing.watch([true, true]);

		await viewing.save(1, {
			duration_seconds: 1400,
			finished: true,
			position_seconds: 1400,
		});

		expect(await viewing.rewatchStartedAt()).toBeNull();
		expect(await viewing.rewatchRows()).toEqual([]);
	});
});
