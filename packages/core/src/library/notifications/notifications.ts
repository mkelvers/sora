import { day, defined } from "@sora/shared";
import { and, eq, gt, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";

import { seriesAllowed } from "../../catalog/visibility";
import { db } from "../../database/client";
import {
	episodeProgress,
	notificationDismissal,
	notificationRead,
	seriesState,
} from "../../database/schema/library";
import { episodeDub } from "../../database/schema/playback";
import { series, titleEpisode } from "../../database/schema/series";
import type { Notification } from "../../models/library";
import { effectiveStill } from "../../series/edges";
import { releaseTime, releasedBetween } from "../../series/episodes";
import { listedDatesOf, toCards } from "../../series/queries";
import { preferences } from "../preferences/preferences";
import { Continuity } from "./continuity";
import { Message } from "./message";

/** A profile's latest notifications, and how many of all its notifications are unread. */
export interface Notifications {
	items: Notification[];
	unread: number;
}

/** How long a notification is listed after it came out. */
const lifetimeMs = 30 * day;

/** One episode that came out, or was dubbed, as {@link groupReleases} reads it. */
export interface ReleasedEpisode {
	seriesId: string;
	/** The episode's number in the series, from 1. */
	number: number;
	title: string | null;
	stillUrl: string | null;
	/** When the episode came out, or its dub when `dubbed`. */
	releasedAt: Date;
	/** Whether the profile played it. */
	watched: boolean;
	/** Whether it is the episode's English dub that came out, not the episode. */
	dubbed: boolean;
}

/** A notification before its series' card is attached. */
export type NotificationGroup = Omit<Notification, "series" | "message"> & {
	seriesId: string;
};

/**
 * Groups episodes of a series that came out at the same moment, newest first.
 * Playing an episode clears its notification, but not its `dub` one, which is news of episodes
 * already out.
 * The ID is the series and first episode, so it survives a corrected release time.
 */
export const groupReleases = (
	episodes: readonly ReleasedEpisode[],
	dismissed: ReadonlySet<string> = new Set(),
	read: ReadonlySet<string> = new Set(),
): NotificationGroup[] => {
	const moments = new Map<string, ReleasedEpisode[]>();

	for (const episode of episodes) {
		const moment = `${episode.seriesId}:${episode.releasedAt.getTime()}:${episode.dubbed}`;
		moments.set(moment, [...(moments.get(moment) ?? []), episode]);
	}

	return [...moments.values()]
		.flatMap((group): NotificationGroup[] => {
			const sorted = group.toSorted((left, right) => left.number - right.number);
			const first = defined(sorted[0]);
			const last = defined(sorted.at(-1));
			let suffix = "";

			if (first.dubbed) {
				suffix = ":dub";
			}

			const id = `${first.seriesId}:${first.number}${suffix}`;
			const isPremiere = !first.dubbed && first.number === 1;
			let kind: NotificationGroup["kind"] = "episodes";

			if (first.dubbed) {
				kind = "dub";
			} else if (isPremiere) {
				kind = "premiere";
			}

			const settled =
				dismissed.has(id) || (!first.dubbed && group.some((episode) => episode.watched));

			if (settled) {
				return [];
			}

			let still = last.stillUrl;

			if (isPremiere) {
				still = first.stillUrl;
			}

			return [
				{
					episode_title: last.title,
					first_episode: first.number,
					id,
					kind,
					last_episode: last.number,
					released_at: first.releasedAt.toISOString(),
					seriesId: first.seriesId,
					still_url: still,
					unread: !read.has(id),
				},
			];
		})
		.toSorted(
			(left, right) =>
				right.released_at.localeCompare(left.released_at) || right.id.localeCompare(left.id),
		);
};

/** A connected season that was announced, as {@link announcements} reads it. */
export interface AnnouncedSeries {
	seriesId: string;
	/** When Sora first stored the series, which stands in for when it was announced. */
	storedAt: Date;
}

/** One `announced` notification per season, apart from its premiere's. */
export const announcements = (
	announced: readonly AnnouncedSeries[],
	dismissed: ReadonlySet<string> = new Set(),
	read: ReadonlySet<string> = new Set(),
): NotificationGroup[] =>
	announced.flatMap(({ seriesId, storedAt }): NotificationGroup[] => {
		const id = `${seriesId}:announced`;

		if (dismissed.has(id)) {
			return [];
		}

		return [
			{
				episode_title: null,
				first_episode: null,
				id,
				kind: "announced",
				last_episode: null,
				released_at: storedAt.toISOString(),
				seriesId,
				still_url: null,
				unread: !read.has(id),
			},
		];
	});

export const notifications = {
	/**
	 * Deletes one of a profile's notifications, so it is never listed again.
	 * Deleting one that is not listed, or already deleted, changes nothing.
	 *
	 * @param id - A `Notification.id`.
	 */
	async dismiss(userId: string, id: string) {
		const now = new Date();
		await db.transaction(async (tx) => {
			await tx
				.delete(notificationDismissal)
				.where(
					and(
						eq(notificationDismissal.userId, userId),
						lt(notificationDismissal.dismissedAt, new Date(now.getTime() - lifetimeMs)),
					),
				);
			await tx
				.insert(notificationDismissal)
				.values({
					dismissedAt: now,
					notificationId: id,
					userId,
				})
				.onConflictDoNothing();
		});
	},

	/**
	 * What came out in the last 30 days for saved or played series and their connected seasons.
	 * - A dropped series sends nothing, even when it has progress.
	 * - Connected seasons notify of every release, and once when they are announced.
	 * - A notification goes when an episode is played or it is deleted.
	 */
	async list(
		userId: string,
		options: {
			/** Defaults to 30. */
			limit?: number;
		} = {},
		now = new Date(),
	): Promise<Notifications> {
		const nothing = {
			items: [],
			unread: 0,
		};

		const since = new Date(now.getTime() - lifetimeMs);

		const [states, watched] = await Promise.all([
			db
				.select({
					addedAt: seriesState.addedAt,
					anilistId: series.anilistId,
					status: seriesState.status,
				})
				.from(seriesState)
				.innerJoin(series, eq(series.id, seriesState.seriesId))
				.where(and(eq(seriesState.userId, userId), isNotNull(seriesState.status), seriesAllowed)),
			db
				.select({
					anilistId: series.anilistId,
					watchedAt: sql<Date>`min(${episodeProgress.watchedAt})`.mapWith(
						episodeProgress.watchedAt,
					),
				})
				.from(episodeProgress)
				.innerJoin(series, eq(series.id, episodeProgress.seriesId))
				.where(and(eq(episodeProgress.userId, userId), seriesAllowed))
				.groupBy(series.anilistId),
		]);

		const excluded = new Set(
			states.filter((state) => state.status === "dropped").map((state) => state.anilistId),
		);

		const followed = new Map(
			states.flatMap((state) => {
				if (state.status !== "dropped" && state.addedAt) {
					return [[state.anilistId, state.addedAt] as const];
				}

				return [];
			}),
		);

		for (const entry of watched) {
			const savedAt = followed.get(entry.anilistId);

			const firstWatch = !excluded.has(entry.anilistId) && (!savedAt || entry.watchedAt < savedAt);

			if (firstWatch) {
				followed.set(entry.anilistId, entry.watchedAt);
			}
		}

		if (followed.size === 0) {
			return nothing;
		}

		const following = await new Continuity(followed, excluded).series();

		const rows = await db
			.select()
			.from(series)
			.where(and(inArray(series.anilistId, [...following.keys()]), seriesAllowed));

		const seriesIds = rows.map((row) => row.id);
		const cutoffs = new Map(rows.map((row) => [row.id, defined(following.get(row.anilistId))]));
		const saved = new Set(states.map((state) => state.anilistId));

		const announced = rows.flatMap((row): AnnouncedSeries[] => {
			const isAnnounced =
				row.status === "NOT_YET_RELEASED" &&
				!saved.has(row.anilistId) &&
				row.createdAt > defined(cutoffs.get(row.id)) &&
				row.createdAt > since &&
				row.createdAt <= now;

			if (!isAnnounced) {
				return [];
			}

			return [
				{
					seriesId: row.id,
					storedAt: row.createdAt,
				},
			];
		});

		const episodeColumns = {
			number: titleEpisode.number,
			seriesId: titleEpisode.seriesId,
			stillUrl: effectiveStill,
			title: titleEpisode.title,
		};

		const [aired, dubs, played, dismissals, reads] = await Promise.all([
			db
				.select({
					...episodeColumns,
					releasedAt: sql<Date>`${releaseTime}`.mapWith(titleEpisode.airedAt),
				})
				.from(titleEpisode)
				.innerJoin(series, eq(series.id, titleEpisode.seriesId))
				.where(and(inArray(titleEpisode.seriesId, seriesIds), releasedBetween(since, now))),
			db
				.select({
					...episodeColumns,
					releasedAt: sql<Date>`${episodeDub.releasedAt}`.mapWith(titleEpisode.airedAt),
				})
				.from(titleEpisode)
				.innerJoin(series, eq(series.id, titleEpisode.seriesId))
				.innerJoin(
					episodeDub,
					and(
						eq(episodeDub.anilistId, series.anilistId),
						eq(episodeDub.episode, titleEpisode.number),
					),
				)
				.where(
					and(
						inArray(titleEpisode.seriesId, seriesIds),
						isNotNull(episodeDub.releasedAt),
						gt(episodeDub.releasedAt, since),
						lte(episodeDub.releasedAt, now),
					),
				),
			db
				.select({
					episode: episodeProgress.episode,
					seriesId: episodeProgress.seriesId,
				})
				.from(episodeProgress)
				.where(
					and(eq(episodeProgress.userId, userId), inArray(episodeProgress.seriesId, seriesIds)),
				),
			db
				.select({
					notificationId: notificationDismissal.notificationId,
				})
				.from(notificationDismissal)
				.where(eq(notificationDismissal.userId, userId)),
			db
				.select({
					notificationId: notificationRead.notificationId,
				})
				.from(notificationRead)
				.where(eq(notificationRead.userId, userId)),
		]);

		const releases = [
			...aired.map((row) => ({
				...row,
				dubbed: false,
			})),
			...dubs.map((row) => ({
				...row,
				dubbed: true,
			})),
		].filter((row) => row.releasedAt > defined(cutoffs.get(row.seriesId)));

		if (releases.length === 0 && announced.length === 0) {
			return nothing;
		}

		// Check availability only for titles with recent news. A large library can
		// otherwise load tens of thousands of old episodes for an unread badge.
		const releasedIds = new Set(releases.map((row) => row.seriesId));
		const listed = await listedDatesOf(rows.filter((row) => releasedIds.has(row.id)));
		const playedKeys = new Set(played.map((row) => `${row.seriesId}:${row.episode}`));

		const episodes = releases
			.values()
			.filter((row) => listed.get(row.seriesId)?.some((episode) => episode.number === row.number))
			.map((row) => ({
				...row,
				watched: playedKeys.has(`${row.seriesId}:${row.number}`),
			}))
			.toArray();

		const { hide_spoilers: hideSpoilers, notifications: wanted } =
			await preferences.profile(userId);

		const kinds: Record<NotificationGroup["kind"], boolean> = {
			announced: wanted.premieres,
			dub: wanted.dubs,
			episodes: wanted.episodes,
			premiere: wanted.premieres,
		};

		const dismissed = new Set(dismissals.map((row) => row.notificationId));
		const read = new Set(reads.map((row) => row.notificationId));

		const all = [
			...groupReleases(episodes, dismissed, read),
			...announcements(announced, dismissed, read),
		]
			.toSorted(
				(left, right) =>
					right.released_at.localeCompare(left.released_at) || right.id.localeCompare(left.id),
			)
			.values()
			.filter((group) => kinds[group.kind])
			.map((group) => {
				if (hideSpoilers) {
					return {
						...group,
						episode_title: null,
					};
				}

				return group;
			})
			.toArray();

		const groups = all.slice(0, options.limit ?? 30);
		const shownIds = new Set(groups.map((group) => group.seriesId));
		const shownRows = rows.filter((row) => shownIds.has(row.id));
		const startDates = new Map(shownRows.map((row) => [row.id, row.startDate]));
		const cards = await toCards(shownRows);

		return {
			items: groups.flatMap(({ seriesId, ...group }): Notification[] => {
				const card = cards.get(seriesId);

				if (card) {
					return [
						{
							...group,
							message: new Message(group, {
								movie: card.format === "MOVIE",
								startDate: startDates.get(seriesId) ?? null,
							}).text,
							series: card,
						},
					];
				}

				return [];
			}),
			unread: all.filter((group) => group.unread).length,
		};
	},

	/** Pass the IDs the profile was shown, so one that came out meanwhile stays unread. */
	async markRead(userId: string, ids: readonly string[]) {
		if (ids.length === 0) {
			return;
		}

		const now = new Date();
		await db.transaction(async (tx) => {
			await tx
				.delete(notificationRead)
				.where(
					and(
						eq(notificationRead.userId, userId),
						lt(notificationRead.readAt, new Date(now.getTime() - lifetimeMs)),
					),
				);
			await tx
				.insert(notificationRead)
				.values(
					ids.map((id) => ({
						notificationId: id,
						readAt: now,
						userId,
					})),
				)
				.onConflictDoNothing();
		});
	},
};
