import { describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { db } from "../database/client";
import { user } from "../database/schema/auth";
import {
	episodeProgress,
	featuredPick,
	importConnection,
	importRecord,
	list,
	notificationDismissal,
	notificationRead,
	playbackPreference,
	profilePreference,
	seriesRating,
	seriesState,
} from "../database/schema/library";
import { series } from "../database/schema/series";
import { profiles } from "./profiles";

const tables = [
	episodeProgress,
	featuredPick,
	importConnection,
	importRecord,
	list,
	notificationDismissal,
	notificationRead,
	playbackPreference,
	profilePreference,
	seriesRating,
	seriesState,
];

class Household {
	readonly account = `profiles-test-${crypto.randomUUID()}`;
	readonly seriesId = `${this.account}-series`;

	async open() {
		await db.insert(user).values({
			displayUsername: this.account,
			email: `${this.account}@sora.invalid`,
			id: this.account,
			name: "Profiles test",
			username: this.account,
		});
		await db.insert(series).values({
			anilistId: -Math.floor(Math.random() * 1_000_000_000) - 1,
			id: this.seriesId,
			key: this.seriesId,
			kind: "standalone",
			laidOutAt: new Date(),
			status: "FINISHED",
			title: "Profiles test",
		});
	}

	async join(name: string) {
		const { id: userId } = await profiles.create(this.account, {
			name,
		});

		const { seriesId } = this;
		const now = new Date();
		await db.insert(episodeProgress).values({
			durationSeconds: 1400,
			episode: 1,
			finished: true,
			positionSeconds: 1400,
			seriesId,
			userId,
		});
		await db.insert(featuredPick).values({
			position: 0,
			rotation: 1,
			seriesId,
			userId,
		});
		await db.insert(importConnection).values({
			accountName: "someone",
			source: "anilist_account",
			userId,
		});
		await db.insert(importRecord).values({
			episodes: [],
			id: userId,
			seriesIds: [],
			userId,
		});
		await db.insert(list).values({
			id: userId,
			name: "Isekai",
			userId,
		});
		await db.insert(notificationDismissal).values({
			dismissedAt: now,
			notificationId: "one",
			userId,
		});
		await db.insert(notificationRead).values({
			notificationId: "one",
			readAt: now,
			userId,
		});
		await db.insert(playbackPreference).values({
			userId,
		});
		await db.insert(profilePreference).values({
			userId,
		});
		await db.insert(seriesRating).values({
			rating: 5,
			seriesId,
			userId,
		});
		await db.insert(seriesState).values({
			addedAt: now,
			seriesId,
			status: "completed",
			statusChangedAt: now,
			userId,
		});

		return userId;
	}

	static async rows(userId: string) {
		const found = await Promise.all(
			tables.map((table) =>
				db
					.select({
						userId: table.userId,
					})
					.from(table)
					.where(eq(table.userId, userId)),
			),
		);

		return found.map((rows) => rows.length);
	}
}

describe("deleting a profile", () => {
	test("deletes everything it owns and nothing of the others", async () => {
		const household = new Household();
		await household.open();
		const removed = await household.join("Removed");
		const kept = await household.join("Kept");

		await profiles.remove(household.account, removed);

		expect(await Household.rows(removed)).toEqual(tables.map(() => 0));
		expect(await Household.rows(kept)).toEqual(tables.map(() => 1));
		const left = await profiles.list(household.account);

		expect(left.map(({ id }) => id)).toEqual([kept]);
	});
});
