import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	integer,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	uniqueIndex,
} from "drizzle-orm/pg-core";

import { profile } from "./auth";
import { jsonb, timestamptz } from "./columns";
import { series } from "./series";

/**
 * A title featured on one user's home page for one rotation (see
 * `numberOf`), in `position` order. Kept for the rotation before as well,
 * so the next never features the same titles again.
 */
export const featuredPick = pgTable(
	"featured_pick",
	{
		position: integer("position").notNull(),
		rotation: integer("rotation").notNull(),
		seriesId: text("series_id")
			.notNull()
			.references(() => series.id, {
				onDelete: "cascade",
			}),
		userId: text("user_id")
			.notNull()
			.references(() => profile.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.userId, table.rotation, table.seriesId],
		}),
	],
);

/**
 * How one user likes episodes to play, remembered from what they pick in
 * the player. A user without a row plays everything the default way; see
 * `preferences.playback`.
 */
export const playbackPreference = pgTable("playback_preference", {
	/** `sub`, `dub`, or `raw`; `null` plays the first version an episode has. */
	audio: text("audio"),
	/** Whether openings and endings are skipped without asking. */
	autoSkip: boolean("auto_skip").notNull().default(false),
	/** Whether the next episode starts by itself when one ends. */
	autoplayNext: boolean("autoplay_next").notNull().default(true),
	/** The tallest picture, in pixels, to play when a stream has it; `null` picks automatically. */
	quality: integer("quality"),
	/**
	 * How subtitles look: the fields of `SubtitleStyle` the user changed. A
	 * field missing here, or holding a value Sora no longer offers, has its
	 * default.
	 */
	subtitleStyle: jsonb("subtitle_style").$type<unknown>().notNull().default({}),
	/**
	 * The subtitles picked for each audio, keyed by `sub` or `dub`: a track's
	 * language and kind, or `null` for none. An audio missing here shows its
	 * default track.
	 */
	subtitles: jsonb("subtitles").$type<unknown>().notNull().default({}),
	updatedAt: timestamptz("updated_at").notNull().defaultNow(),
	userId: text("user_id")
		.primaryKey()
		.references(() => profile.id, {
			onDelete: "cascade",
		}),
});

/** What one profile chose about how Sora looks and what it tells them, apart from playback. */
export const profilePreference = pgTable("profile_preference", {
	/** Whether episodes the profile has not watched hide their picture, title and summary. */
	hideSpoilers: boolean("hide_spoilers").notNull().default(false),
	/** Whether a dub coming out for a title the profile follows is a notification. */
	notifyDubs: boolean("notify_dubs").notNull().default(true),
	/** Whether new episodes of a title the profile follows are notifications. */
	notifyEpisodes: boolean("notify_episodes").notNull().default(true),
	/** Whether a season or film premiering for a title the profile follows is a notification. */
	notifyPremieres: boolean("notify_premieres").notNull().default(true),
	updatedAt: timestamptz("updated_at").notNull().defaultNow(),
	userId: text("user_id")
		.primaryKey()
		.references(() => profile.id, {
			onDelete: "cascade",
		}),
});

/**
 * How far one user is into one episode: where they stopped, of how long it
 * runs. Written while the episode plays; see `progress.save`. A rewatch of a
 * series (see `seriesState.rewatchStartedAt`) has rows of its own, so
 * playing it never changes what the user watched before.
 */
export const episodeProgress = pgTable(
	"episode_progress",
	{
		durationSeconds: integer("duration_seconds").notNull(),
		/** The episode's number in the series, from 1. */
		episode: integer("episode").notNull(),
		/** Whether the user stopped where the episode is over; see `Progress.finished`. */
		finished: boolean("finished").notNull(),
		positionSeconds: integer("position_seconds").notNull(),
		/**
		 * Whether the row is from the rewatch the user is in the middle of
		 * rather than from their first viewing. Ending the rewatch deletes it.
		 */
		rewatch: boolean("rewatch").notNull().default(false),
		seriesId: text("series_id")
			.notNull()
			.references(() => series.id, {
				onDelete: "cascade",
			}),
		userId: text("user_id")
			.notNull()
			.references(() => profile.id, {
				onDelete: "cascade",
			}),
		/** When the user last played the episode. */
		watchedAt: timestamptz("watched_at").notNull().defaultNow(),
	},
	(table) => [
		primaryKey({
			columns: [table.userId, table.seriesId, table.episode, table.rewatch],
		}),
		index("episode_progress_watched_at_idx").on(table.userId, table.watchedAt),
	],
);

/** Where one user is with a series on their watchlist; see `WatchlistStatus`. */
export const watchlistStatus = pgEnum("watchlist_status", [
	"watching",
	"plan_to_watch",
	"completed",
	"dropped",
]);

/**
 * What one user decided about one series, as against the episodes they
 * played of it, which {@link episodeProgress} holds: whether it is on their
 * watchlist and with what status, whether they are watching it again, and
 * whether they took it out of Continue Watching. A row left with none of
 * these is deleted; see `clearSeries`.
 */
export const seriesState = pgTable(
	"series_state",
	{
		/** When the series was put on the watchlist; `null` when it is not on it. */
		addedAt: timestamptz("added_at"),
		/**
		 * When the user took the series' card out of Continue Watching. The card
		 * stays out until they play an episode after this; see
		 * `progress.dismiss`.
		 */
		dismissedAt: timestamptz("dismissed_at"),
		/**
		 * When the user started watching the series again from the start, after
		 * finishing it. While it is set, their progress is the rewatch's own
		 * (see `episodeProgress.rewatch`); finishing the last episode again, or
		 * marking the series watched, clears it. See `progress.rewatch`.
		 */
		rewatchStartedAt: timestamptz("rewatch_started_at"),
		seriesId: text("series_id")
			.notNull()
			.references(() => series.id, {
				onDelete: "cascade",
			}),
		/**
		 * The series' status on the watchlist; `null` when it is not on it. The
		 * user sets it; playing an episode moves it on as `afterPlayback`
		 * says. Taking the series off the watchlist keeps the user's progress.
		 */
		status: watchlistStatus("status"),
		/** When the status last changed; `null` when it is not on the watchlist. */
		statusChangedAt: timestamptz("status_changed_at"),
		userId: text("user_id")
			.notNull()
			.references(() => profile.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.userId, table.seriesId],
		}),
		index("series_state_status_changed_at_idx").on(table.userId, table.statusChangedAt),
		check(
			"series_state_watchlist_check",
			sql`(${table.status} is null) = (${table.addedAt} is null) and (${table.status} is null) = (${table.statusChangedAt} is null)`,
		),
	],
);

export const list = pgTable(
	"list",
	{
		createdAt: timestamptz("created_at").notNull().defaultNow(),
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => profile.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [uniqueIndex("list_user_id_name_idx").on(table.userId, sql`lower(${table.name})`)],
);

export const listTitle = pgTable(
	"list_title",
	{
		addedAt: timestamptz("added_at").notNull().defaultNow(),
		listId: text("list_id")
			.notNull()
			.references(() => list.id, {
				onDelete: "cascade",
			}),
		// Not tied to `seriesState`: a title taken off the watchlist returns to its lists when added back.
		seriesId: text("series_id")
			.notNull()
			.references(() => series.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.listId, table.seriesId],
		}),
	],
);

/**
 * How many stars, 1 to 5, one user gave a series. It says what they liked:
 * recommendations weigh a series by it (see `recommendations.list`). Rating a
 * series again replaces the stars; the user's other choices about it live in
 * {@link seriesState}.
 */
export const seriesRating = pgTable(
	"series_rating",
	{
		ratedAt: timestamptz("rated_at").notNull().defaultNow(),
		rating: integer("rating").notNull(),
		seriesId: text("series_id")
			.notNull()
			.references(() => series.id, {
				onDelete: "cascade",
			}),
		userId: text("user_id")
			.notNull()
			.references(() => profile.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.userId, table.seriesId],
		}),
		check("series_rating_stars_check", sql`${table.rating} between 1 and 5`),
	],
);

/**
 * An account on another site a profile connected to import from, kept so
 * the page can say which one it is and let the profile disconnect it. No
 * access is kept: connecting again asks the site for a new code.
 */
export const importConnection = pgTable(
	"import_connection",
	{
		accountName: text("account_name").notNull(),
		connectedAt: timestamptz("connected_at").notNull().defaultNow(),
		/** `anilist_account` or `myanimelist_account`. */
		source: text("source").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => profile.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.userId, table.source],
		}),
	],
);

/**
 * What a profile's latest import added, so it can be undone. A new import
 * replaces it: only the last one is ever undone.
 */
export const importRecord = pgTable("import_record", {
	createdAt: timestamptz("created_at").notNull().defaultNow(),
	/** The `[series ID, episode, rewatch]` of every episode row the import inserted. */
	episodes: jsonb("episodes").$type<unknown>().notNull(),
	id: text("id").notNull(),
	/** The IDs of the lists the import made, and the `[list ID, series ID]` of every title it put in one. */
	lists: jsonb("lists").$type<unknown>().notNull().default({
		created: [],
		titles: [],
	}),
	/** Ratings inserted by the import, including their values and timestamps so Undo keeps later edits. */
	ratings: jsonb("ratings").$type<unknown>().notNull().default([]),
	/** The series the import put in the middle of a rewatch. */
	rewatches: jsonb("rewatches").$type<unknown>().notNull().default([]),
	/** The series the import put on the watchlist. */
	seriesIds: jsonb("series_ids").$type<unknown>().notNull(),
	userId: text("user_id")
		.primaryKey()
		.references(() => profile.id, {
			onDelete: "cascade",
		}),
});

/**
 * The notifications one user marked read. A notification is not stored:
 * `notifications.list` works out what came out from saved or played series and the
 * episodes' release times, so only the user's marks are. A mark is deleted
 * once its notification would no longer be listed.
 */
export const notificationRead = pgTable(
	"notification_read",
	{
		notificationId: text("notification_id").notNull(),
		readAt: timestamptz("read_at").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => profile.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.userId, table.notificationId],
		}),
	],
);

/** The notifications one user deleted, kept until they would no longer be listed anyway. */
export const notificationDismissal = pgTable(
	"notification_dismissal",
	{
		dismissedAt: timestamptz("dismissed_at").notNull(),
		notificationId: text("notification_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => profile.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.userId, table.notificationId],
		}),
	],
);
