import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	pgTable,
	primaryKey,
	real,
	smallint,
	text,
} from "drizzle-orm/pg-core";

import type { TimelineShift } from "../../playback/streams/align";
import type { TranscriptionOutcome } from "../../playback/subtitles/backlog";
import type { CueAnchor } from "../../playback/subtitles/refine";
import { jsonb, timestamptz } from "./columns";
import { series } from "./series";

/**
 * The result of matching an AniList anime to a stream provider's catalogue.
 *
 * A row with a null `providerMediaId` records that no confident match exists,
 * so the expensive fuzzy search is not repeated on every request.
 */
export const providerMapping = pgTable(
	"provider_mapping",
	{
		anilistId: integer("anilist_id").notNull(),
		/**
		 * Episodes of the provider's series that belong to earlier parts, for a
		 * part the provider files under its prequel: the anime's first episode
		 * is the provider's episode `episodeOffset + 1`.
		 */
		episodeOffset: integer("episode_offset").notNull().default(0),
		matchedTitle: text("matched_title"),
		method: text("method"),
		provider: text("provider").notNull(),
		providerMediaId: text("provider_media_id"),
		resolvedAt: timestamptz("resolved_at").notNull(),
	},
	(table) => [
		primaryKey({
			columns: [table.anilistId, table.provider],
		}),
	],
);

/**
 * A provider's episode list for one anime, stored permanently.
 *
 * Only the airing scheduler refreshes a stored list, while the anime is still
 * airing. Stream URLs expire and are never stored here.
 */
export const providerEpisodes = pgTable(
	"provider_episodes",
	{
		anilistId: integer("anilist_id").notNull(),
		fetchedAt: timestamptz("fetched_at").notNull(),
		/**
		 * The audio languages any episode in `units` offers, dub before sub before
		 * raw. Postgres keeps it in step with `units`, so a card can show a
		 * title's audio without reading and parsing every episode.
		 */
		languages: text("languages")
			.array()
			.$type<("dub" | "sub" | "raw")[]>()
			.notNull()
			.generatedAlwaysAs(
				sql`array_remove(array[
					case when units @> '[{"languages":["dub"]}]'::jsonb then 'dub' end,
					case when units @> '[{"languages":["sub"]}]'::jsonb then 'sub' end,
					case when units @> '[{"languages":["raw"]}]'::jsonb then 'raw' end
				]::text[], null)`,
			),
		provider: text("provider").notNull(),
		units: jsonb("units").$type<unknown>().notNull(),
	},
	(table) => [
		primaryKey({
			columns: [table.anilistId, table.provider],
		}),
	],
);

/**
 * When AniKoto first carried each English dub, recorded as it happens because no schedule covers
 * every dub.
 * Every dubbed episode has a row, so a dub that drops out for a while isn't new when it returns.
 */
export const episodeDub = pgTable(
	"episode_dub",
	{
		anilistId: integer("anilist_id").notNull(),
		/** The episode as its AniList entry numbers it. */
		episode: integer("episode").notNull(),
		/**
		 * When the dub came out, or `null` for one nobody saw come out: AniKoto
		 * carried it when its list was first stored, or added it together with
		 * the episode.
		 */
		releasedAt: timestamptz("released_at"),
	},
	(table) => [
		primaryKey({
			columns: [table.anilistId, table.episode],
		}),
		index("episode_dub_released_at_idx").on(table.releasedAt),
	],
);

/** MyAnimeList's age ratings, which AniKoto copies; see {@link anikotoSeries}. */
export type AgeRating = "G" | "PG" | "PG-13" | "R" | "R+" | "Rx";

/**
 * AniKoto's catalogue, mirrored so an anime can be matched to its AniKoto
 * series by ID instead of by title. AniKoto records the AniList ID of about
 * half its series and the MyAnimeList ID of nearly all of them.
 *
 * The scheduler keeps it current; see `aniKotoCatalog.sync`.
 */
export const anikotoSeries = pgTable(
	"anikoto_series",
	{
		anikotoId: integer("anikoto_id").primaryKey(),
		anilistId: integer("anilist_id"),
		episodes: integer("episodes"),
		/** The AniList format AniKoto's type corresponds to, such as `TV` or `MOVIE`. */
		format: text("format"),
		malId: integer("mal_id"),
		/**
		 * MyAnimeList's age rating, which AniKoto copies: `G` (all ages), `PG`
		 * (children), `PG-13`, `R` (17+, violence and profanity), `R+` (17+, mild
		 * nudity), or `Rx` (hentai); null when it has none.
		 */
		rating: text("rating").$type<AgeRating>(),
		title: text("title").notNull(),
		/** Every title AniKoto lists: English, romaji, native, and alternatives. */
		titles: jsonb("titles").$type<string[]>().notNull(),
		/** When AniKoto last changed the series; its catalogue is ordered by it. */
		updatedAt: timestamptz("updated_at").notNull(),
		year: integer("year"),
	},
	(table) => [
		index("anikoto_series_anilist_id_idx").on(table.anilistId),
		index("anikoto_series_mal_id_idx").on(table.malId),
	],
);

/**
 * Provider calls per operation and hour, kept for a month.
 * `empty` matters as much as `failed`: a scraper whose site changed often returns nothing
 * instead of throwing.
 */
export const providerCalls = pgTable(
	"provider_calls",
	{
		/** Time spent in every call of the hour, for average latency. */
		durationMs: bigint("duration_ms", {
			mode: "number",
		})
			.notNull()
			.default(0),
		empty: integer("empty").notNull().default(0),
		failed: integer("failed").notNull().default(0),
		/** Start of the hour the calls began in. */
		hour: timestamptz("hour").notNull(),
		lastError: text("last_error"),
		lastErrorAt: timestamptz("last_error_at"),
		ok: integer("ok").notNull().default(0),
		/** The provider interface method, such as `resolve_stream`. */
		operation: text("operation").notNull(),
		provider: text("provider").notNull(),
	},
	(table) => [
		primaryKey({
			columns: [table.provider, table.operation, table.hour],
		}),
		index("provider_calls_hour_idx").on(table.hour),
	],
);

/**
 * The AniList entry each AnimeSchedule show links. A show that links none is `null`, and is
 * looked up again after a week.
 */
export const animeScheduleShow = pgTable("anime_schedule_show", {
	anilistId: integer("anilist_id"),
	resolvedAt: timestamptz("resolved_at").notNull(),
	/** The show's path on AnimeSchedule, such as `yomi-no-tsugai`. */
	route: text("route").primaryKey(),
});

/** How an episode in AnimeSchedule's timetable comes out. */
export type AirType = "raw" | "sub" | "dub";

/**
 * When each episode airs (`raw`), streams subbed (`sub`) and comes out dubbed (`dub`), numbered
 * as AniList does.
 */
export const animeScheduleRelease = pgTable(
	"anime_schedule_release",
	{
		airType: text("air_type").$type<AirType>().notNull(),
		airsAt: timestamptz("airs_at").notNull(),
		/** Whether AnimeSchedule files the show as a donghua, a Chinese animation. */
		donghua: boolean("donghua").notNull().default(false),
		episode: integer("episode").notNull(),
		/** How long an episode runs, in minutes, as AnimeSchedule gives it; null when unknown. */
		lengthMinutes: integer("length_minutes"),
		route: text("route").notNull(),
	},
	(table) => [
		primaryKey({
			columns: [table.route, table.airType, table.episode],
		}),
		index("anime_schedule_release_airs_at_idx").on(table.airsAt),
	],
);

/**
 * How a sub's cues move onto a dub's timeline. Keyed by the pair of encodes, since stream URLs
 * expire.
 * Null `shifts` means the dub doesn't match the sub's script, or the sub has too few lines to
 * tell.
 */
export const subtitleRefinement = pgTable("subtitle_refinement", {
	/** Where each matched cue goes; see `CueAnchor`. */
	anchors: jsonb("anchors").$type<CueAnchor[] | null>(),
	attemptedAt: timestamptz("attempted_at").notNull(),
	/** A hash of the dub's and the sub's playlist paths. */
	key: text("key").primaryKey(),
	/** How the sub's timeline maps onto the dub's for cues without an anchor. */
	shifts: jsonb("shifts").$type<TimelineShift[] | null>(),
});

/**
 * How listening to one dub episode went, so the scheduler can work through
 * every dub an episode at a time and tell which are left; see
 * `backlog.next`. What listening found is kept per pair of encodes, in
 * {@link subtitleRefinement}.
 */
export const dubTranscription = pgTable(
	"dub_transcription",
	{
		attemptedAt: timestamptz("attempted_at").notNull(),
		/** The episode's number in the series, from 1. */
		episode: integer("episode").notNull(),
		/** How many tries in a row failed; 0 once one did not. */
		failures: smallint("failures").notNull().default(0),
		/** See `TranscriptionOutcome`. */
		outcome: text("outcome").$type<TranscriptionOutcome>().notNull(),
		seriesId: text("series_id")
			.notNull()
			.references(() => series.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.seriesId, table.episode],
		}),
		check(
			"dub_transcription_outcome_check",
			sql`${table.outcome} in ('retimed', 'unmatched', 'failed')`,
		),
	],
);

/**
 * Where theme songs play in a video, which replaces the provider's skip segments. A kind with no
 * span keeps the provider's.
 * A row keyed by an episode marks it as looked at; see `episodeDetectionKey`.
 */
export const skipDetection = pgTable("skip_detection", {
	checkedAt: timestamptz("checked_at").notNull(),
	endingEnd: real("ending_end"),
	endingStart: real("ending_start"),
	/** A hash of the video's playlist path; see `videoKey`. */
	key: text("key").primaryKey(),
	/**
	 * The opening song plays only late in the video, over the story or as its
	 * ending, so there is no opening to skip.
	 */
	noOpening: boolean("no_opening").notNull().default(false),
	openingEnd: real("opening_end"),
	openingStart: real("opening_start"),
	/** Theme songs looked for; 0 when AnimeThemes had none for the episode yet. */
	songs: smallint("songs").notNull(),
});

/**
 * Subtitle languages any episode of the series was served with, as BCP 47 tags, including
 * burned-in English.
 */
export const seriesSubtitles = pgTable("series_subtitles", {
	/** When a stream was last looked at for them. */
	checkedAt: timestamptz("checked_at").notNull(),
	languages: text("languages").array().notNull(),
	seriesId: text("series_id")
		.primaryKey()
		.references(() => series.id, {
			onDelete: "cascade",
		}),
});
