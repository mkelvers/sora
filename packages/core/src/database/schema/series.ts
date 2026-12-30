import { sql } from "drizzle-orm";
import {
	boolean,
	doublePrecision,
	index,
	integer,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	unique,
	uuid,
} from "drizzle-orm/pg-core";

import type { MediaRelation, MediaStatus } from "../../anilist/graphql.generated";
import { bytea, jsonb, timestamptz } from "./columns";

export const tmdbMediaType = pgEnum("tmdb_media_type", ["tv", "movie"]);

/**
 * Where an AniList entry lives on TMDB. A null `tmdbId` records that there is no confident
 * match.
 */
export const tmdbMapping = pgTable(
	"tmdb_mapping",
	{
		anilistId: integer("anilist_id").primaryKey(),
		/** TMDB episode number of the entry's first mapped episode, for ordering entries within a show. */
		episodeNumber: integer("episode_number"),
		/** `EpisodeLink[]` for TV mappings, empty otherwise. */
		episodes: jsonb("episodes").$type<unknown>().notNull(),
		mediaType: tmdbMediaType("media_type"),
		/** Which signal decided the match, for diagnosing bad mappings. */
		method: text("method"),
		resolvedAt: timestamptz("resolved_at").notNull(),
		score: doublePrecision("score"),
		/** TMDB season of the entry's first mapped episode; `0` is TMDB's specials season. */
		seasonNumber: integer("season_number"),
		tmdbId: integer("tmdb_id"),
		/** The version of the matching that made the mapping; see `matchingVersion`. */
		version: integer("version").notNull().default(1),
	},
	(table) => [index("tmdb_mapping_target_idx").on(table.mediaType, table.tmdbId)],
);

/**
 * TMDB titles that Fribb/anime-lists links to an AniList entry. Only candidates: matching still
 * decides.
 */
export const tmdbHint = pgTable("tmdb_hint", {
	anilistId: integer("anilist_id").primaryKey(),
	movieIds: integer("movie_ids").array().notNull(),
	showId: integer("show_id"),
});

export const kind = pgEnum("series_kind", ["tv", "movie", "standalone"]);

/** An artwork override meaning the series shows no image of that kind. */
export const noArtwork = "";

/**
 * One title as clients see it: one AniList entry. `id` is the only ID clients see, and never
 * changes.
 */
export const series = pgTable(
	"series",
	{
		/** The AniList entry the series is. */
		anilistId: integer("anilist_id").notNull().unique(),
		backdropUrl: text("backdrop_url"),
		createdAt: timestamptz("created_at").notNull().defaultNow(),
		id: text("id").primaryKey(),
		/**
		 * The `SeriesKey` of the TMDB title the entry was matched to, such as
		 * `tv:82684`, which its backdrop, logo, and episode details come from.
		 * Seasons of one show share it.
		 */
		key: text("key").notNull(),
		kind: kind("kind").notNull(),
		/** When the data of the last layout began to be read; a change from then on needs another. */
		laidOutAt: timestamptz("laid_out_at").notNull(),
		logoUrl: text("logo_url"),
		nextEpisodeAiringAt: timestamptz("next_episode_airing_at"),
		/**
		 * The next episode to air. Written when the series is laid out; the
		 * airing scheduler lays it out again after each broadcast.
		 */
		nextEpisodeNumber: integer("next_episode_number"),
		overview: text("overview"),
		posterUrl: text("poster_url"),
		/**
		 * A poster someone chose in place of the laid-out one; {@link noArtwork}
		 * for none at all, null keeps the laid-out one. A poster tells one
		 * season from another, so it is chosen per series; the backdrop and logo
		 * are the TMDB title's, and chosen for it (see {@link titleArtwork}).
		 * Laying the series out again never writes this, so a choice outlives it.
		 */
		posterUrlOverride: text("poster_url_override"),
		/** `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`. */
		startDate: text("start_date"),
		status: text("status").$type<MediaStatus>(),
		title: text("title").notNull(),
	},
	(table) => [index("series_key_idx").on(table.key)],
);

/**
 * Artwork chosen for a TMDB title, shared by every series laid out from it. Laying a series out
 * never writes it, so a choice survives.
 */
export const titleArtwork = pgTable("title_artwork", {
	/** In place of the laid-out one; {@link noArtwork} for none at all, null keeps the laid-out one. */
	backdropUrlOverride: text("backdrop_url_override"),
	/** Never featured on the home page, for a title whose best backdrop is still not good enough to lead it. */
	hiddenFromFeatured: boolean("hidden_from_featured").notNull().default(false),
	/** When {@link titleImage} last got the title's images from TMDB; `null` until it first has. */
	imagesFetchedAt: timestamptz("images_fetched_at"),
	key: text("key").primaryKey(),
	logoOffsetX: doublePrecision("logo_offset_x").notNull().default(0),
	logoOffsetY: doublePrecision("logo_offset_y").notNull().default(0),
	/**
	 * Where and how large the logo is drawn on a series page: its size
	 * relative to the usual one, and how far it is moved from its usual place,
	 * in widths of the page's hero.
	 */
	logoScale: doublePrecision("logo_scale").notNull().default(1),
	logoUrlOverride: text("logo_url_override"),
});

/** An award a title won or was nominated for, as IMDb names it. */
export interface TitleAward {
	/** The award's event, such as `Crunchyroll Anime Awards`, without the country IMDb names some with. */
	name: string;
	/** The year of the ceremony; null when IMDb does not say. */
	year: number | null;
	/** Won, rather than nominated for. */
	won: boolean;
}

/**
 * What TMDB and, through the IMDb title TMDB links, IMDb say about a TMDB
 * title, keyed by the `SeriesKey` its series share, as {@link titleArtwork}
 * is: the title's US certification, what ratings and keywords say it shows,
 * and the awards it won or was nominated for. Kept by the scheduler and
 * fetched again after a month; see `facts.store`.
 */
export const titleFacts = pgTable("title_facts", {
	awards: jsonb("awards").$type<TitleAward[]>().notNull(),
	/** The US certification TMDB lists, such as `TV-MA` or `PG-13`; null when it lists none. */
	certification: text("certification"),
	/**
	 * What any country's rating of the title warns of, as TMDB lists it, such
	 * as `Violence` or `Fear`; few countries' ratings carry any.
	 */
	descriptors: text("descriptors")
		.array()
		.notNull()
		.default(sql`'{}'`),
	fetchedAt: timestamptz("fetched_at").notNull(),
	/** The IMDb title TMDB links the title to, such as `tt2560140`. */
	imdbId: text("imdb_id"),
	key: text("key").primaryKey(),
	/** TMDB's keywords for the title, such as `combat` or `gore`. */
	keywords: text("keywords")
		.array()
		.notNull()
		.default(sql`'{}'`),
});

/**
 * One episode of a series, numbered as AniList numbers the entry's
 * episodes, from 1. Its details come from the TMDB episode it was matched
 * to, when there is one.
 */
export const titleEpisode = pgTable(
	"series_episode",
	{
		/** `YYYY-MM-DD`, in the calendar of the country it aired in, as TMDB lists it. */
		airDate: text("air_date"),
		/**
		 * When the episode came out: when it aired, from AniList's airing
		 * schedule, or when AniKoto added it, for an episode out before then.
		 * Null when AniList does not schedule it and AniKoto did not have it
		 * before its air date; see `store.save`.
		 */
		airedAt: timestamptz("aired_at"),
		number: integer("number").notNull(),
		overview: text("overview"),
		runtimeMinutes: integer("runtime_minutes"),
		seriesId: text("series_id")
			.notNull()
			.references(() => series.id, {
				onDelete: "cascade",
			}),
		stillUrl: text("still_url"),
		title: text("title"),
		tmdbEpisodeNumber: integer("tmdb_episode_number"),
		tmdbSeasonNumber: integer("tmdb_season_number"),
	},
	(table) => [
		primaryKey({
			columns: [table.seriesId, table.number],
		}),
		index("series_episode_aired_at_idx").on(table.airedAt),
		index("series_episode_undated_air_date_idx")
			.on(table.airDate)
			.where(sql`${table.airedAt} is null`),
	],
);

/**
 * The still chosen for a TMDB episode; see `stills.choose`. A null `path` means TMDB has none,
 * so the backdrop stands in.
 */
export const episodeStill = pgTable(
	"episode_still",
	{
		chosenAt: timestamptz("chosen_at").notNull(),
		episodeNumber: integer("episode_number").notNull(),
		path: text("path"),
		seasonNumber: integer("season_number").notNull(),
		showId: integer("show_id").notNull(),
	},
	(table) => [
		primaryKey({
			columns: [table.showId, table.seasonNumber, table.episodeNumber],
		}),
	],
);

export const imageType = pgEnum("image_type", ["poster", "backdrop", "logo"]);

/**
 * Every image TMDB had for a title, kept until someone asks for a refresh, so choosing artwork
 * never waits on TMDB twice.
 */
export const titleImage = pgTable(
	"title_image",
	{
		height: integer("height").notNull(),
		/** Whether the image is a collage of panels rather than one picture; null until it was looked at (see `collage.test`). */
		isCollage: boolean("is_collage"),
		key: text("key")
			.notNull()
			.references(() => titleArtwork.key, {
				onDelete: "cascade",
			}),
		/** ISO 639-1 code of any text on the image; null when it has none. */
		language: text("language"),
		/** TMDB's number of the season a poster is for; null for the title's own. */
		seasonNumber: integer("season_number"),
		type: imageType("type").notNull(),
		/** The original size on TMDB's image host. */
		url: text("url").notNull(),
		voteAverage: doublePrecision("vote_average").notNull(),
		voteCount: integer("vote_count").notNull(),
		width: integer("width").notNull(),
	},
	(table) => [
		primaryKey({
			columns: [table.key, table.type, table.url],
		}),
	],
);

/** Where an upscale of a title's backdrop stands; see {@link titleBackdropUpscale}. */
export type UpscaleStatus = "pending" | "done" | "failed";

/**
 * A backdrop of a TMDB title, upscaled so it stays sharp at the largest size
 * it is shown at: the original is `sourceUrl` of {@link titleImage}, the
 * upscaled picture is kept here as `image`. It is made by the scheduler once
 * someone asks (see `upscales.request`) and, when it is ready, chosen as the
 * title's backdrop (see {@link titleArtwork}) if the title still shows the
 * original, chosen or by default.
 */
export const titleBackdropUpscale = pgTable(
	"title_backdrop_upscale",
	{
		createdAt: timestamptz("created_at").notNull().defaultNow(),
		/** Why the last try failed; null otherwise. */
		failure: text("failure"),
		height: integer("height"),
		id: uuid("id").primaryKey().defaultRandom(),
		/** A JPEG; null until `status` is done. */
		image: bytea("image"),
		key: text("key")
			.notNull()
			.references(() => titleArtwork.key, {
				onDelete: "cascade",
			}),
		/**
		 * Which version of the upscaling made `image`, so the scheduler can remake
		 * upscales an older one made; see `currentMethod` in `upscales`. 1 is a 2× pass of
		 * realesr-animevideov3 over the original.
		 */
		method: integer("method").notNull().default(1),
		/** The original on TMDB's image host, as {@link titleImage} lists it. */
		sourceUrl: text("source_url").notNull(),
		status: text("status").$type<UpscaleStatus>().notNull().default("pending"),
		width: integer("width"),
	},
	(table) => [unique("title_backdrop_upscale_source_idx").on(table.key, table.sourceUrl)],
);

/**
 * The average colour down an image's left and right edges, keyed by its URL,
 * so a page can fill the space beside a backdrop shown whole with colours
 * that continue it. Measured once per URL; see `edges.store`.
 */
export const imageEdge = pgTable("image_edge", {
	/** `#rrggbb`. */
	left: text("left").notNull(),
	/** `#rrggbb`. */
	right: text("right").notNull(),
	url: text("url").primaryKey(),
});

/**
 * How AniList relates entries. Related ones are recorded by AniList ID, since they may not be
 * stored yet.
 */
export const titleRelation = pgTable(
	"series_related",
	{
		anilistId: integer("anilist_id").notNull(),
		/** The order AniList lists the relations in, from 0. */
		position: integer("position").notNull(),
		/** How AniList relates the entry to the series' own, such as `SEQUEL`. */
		relation: text("relation").$type<MediaRelation>().notNull(),
		seriesId: text("series_id")
			.notNull()
			.references(() => series.id, {
				onDelete: "cascade",
			}),
	},
	(table) => [
		primaryKey({
			columns: [table.seriesId, table.anilistId],
		}),
		index("series_related_anilist_idx").on(table.anilistId),
	],
);
