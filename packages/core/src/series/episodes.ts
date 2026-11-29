import { hour } from "@sora/shared";
import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "../database/client";
import { animeSearch } from "../database/schema/catalog";
import { anikotoSeries, providerEpisodes, providerMapping } from "../database/schema/playback";
import { series, titleEpisode } from "../database/schema/series";
import { UnknownEpisodeError, UnknownSeriesError } from "../errors";
import { getStoredUnits } from "../playback/episodes/episodes";
import { aniKoto } from "../playback/providers/registry";

/**
 * An episode of a series together with the AniList entry it belongs to.
 *
 * Clients address episodes by series and number; provider matching is keyed
 * by AniList entry and episode. An episode's number is the same in both.
 */
export interface LocatedEpisode {
	seriesId: string;
	/** The episode's number in the series, from 1. */
	number: number;
	anilistId: number;
}

/**
 * Finds the AniList entry an episode of a series belongs to.
 *
 * @throws {UnknownSeriesError} when the ID does not identify a series.
 * @throws {UnknownEpisodeError} when the series has no such episode.
 */
export const locate = async (id: string, number: number): Promise<LocatedEpisode> => {
	const [row] = await db
		.select({
			anilistId: series.anilistId,
			number: titleEpisode.number,
		})
		.from(series)
		.leftJoin(
			titleEpisode,
			and(eq(titleEpisode.seriesId, series.id), eq(titleEpisode.number, number)),
		)
		.where(eq(series.id, id))
		.limit(1);

	if (!row) {
		throw new UnknownSeriesError(id);
	}

	if (row.number === null) {
		throw new UnknownEpisodeError(id, number);
	}

	return {
		anilistId: row.anilistId,
		number,
		seriesId: id,
	};
};

/**
 * Whether AniKoto, which decides what can be watched, carries an index
 * entry: its catalogue names the entry, or the entry was matched to it.
 */
export const aniKotoCarries = sql`(exists (select 1 from ${anikotoSeries} where ${anikotoSeries.anilistId} = ${animeSearch.anilistId}) or exists (select 1 from ${providerMapping} where ${providerMapping.provider} = ${aniKoto.id} and ${providerMapping.providerMediaId} is not null and ${providerMapping.anilistId} = ${animeSearch.anilistId}))`;

/** The key an AniList episode is filed under, such as in {@link AniKotoEpisodes}. */
export const anilistKey = (anilistId: number, episode: number) => `${anilistId}:${episode}`;

/** What {@link isReleased} needs to know about a series. */
export interface ReleaseSchedule {
	nextEpisodeNumber: number | null;
	nextEpisodeAiringAt: Date | null;
}

/** What {@link isAvailable} needs to know about an episode. */
export interface EpisodeListingRow {
	number: number;
	/** `YYYY-MM-DD`. */
	airDate: string | null;
	airedAt: Date | null;
	tmdbEpisodeNumber: number | null;
}

/**
 * When an episode came out, in a query: when it aired, or the start of its
 * air date when AniList has no airing time. See {@link releasedAtOf} for an
 * episode already loaded.
 */
export const releaseTime = sql<Date>`coalesce(${titleEpisode.airedAt}, (${titleEpisode.airDate} || 'T00:00:00Z')::timestamptz)`;

/**
 * Whether an episode came out from `since` to `until`, in a query.
 *
 * Narrows by `aired_at` and `air_date` first, which their indexes answer, and
 * then applies {@link releaseTime} exactly: asking for the latter alone
 * computes it for every episode stored.
 */
export const releasedBetween = (since: Date, until: Date) =>
	and(
		or(
			and(gte(titleEpisode.airedAt, since), lte(titleEpisode.airedAt, until)),
			and(
				isNull(titleEpisode.airedAt),
				gte(titleEpisode.airDate, since.toISOString().slice(0, 10)),
				lte(titleEpisode.airDate, until.toISOString().slice(0, 10)),
			),
		),
		gte(releaseTime, since),
		lte(releaseTime, until),
	);

/**
 * When an episode came out, as {@link releaseTime} says, or `null`
 * when it has neither an airing time nor an air date.
 */
export const releasedAtOf = (episode: Pick<EpisodeListingRow, "airDate" | "airedAt">) => {
	if (episode.airedAt !== null) {
		return episode.airedAt;
	}

	if (episode.airDate === null) {
		return null;
	}

	return new Date(`${episode.airDate}T00:00:00Z`);
};

/**
 * Whether an episode has been released: it is not at or past the series'
 * announced next episode, and has aired (see {@link releasedAtOf}); one with
 * no date at all counts as aired.
 */
export const isReleased = (
	title: ReleaseSchedule,
	episode: Pick<EpisodeListingRow, "number" | "airDate" | "airedAt">,
	now = new Date(),
) => {
	const isAhead =
		title.nextEpisodeAiringAt !== null &&
		title.nextEpisodeAiringAt > now &&
		title.nextEpisodeNumber !== null &&
		episode.number >= title.nextEpisodeNumber;

	const releasedAt = releasedAtOf(episode);

	return !isAhead && (releasedAt === null || releasedAt <= now);
};

/** The episodes AniKoto's stored lists carry; see {@link loadCarried}. */
export interface AniKotoEpisodes {
	/** Keyed by {@link anilistKey}. */
	carried: ReadonlySet<string>;
	/** The AniList entries AniKoto has been looked up for, whether it carries them or not. */
	lookedUp: ReadonlySet<number>;
}

/**
 * Reads which episodes of the given AniList entries AniKoto carries, from
 * its stored episode lists, without asking AniKoto.
 *
 * The database picks the episode numbers out of each list, so the lists are
 * not loaded and parsed whole.
 */
export const loadCarried = async (anilistIds: readonly number[]): Promise<AniKotoEpisodes> => {
	if (anilistIds.length === 0) {
		return {
			carried: new Set(),
			lookedUp: new Set(),
		};
	}

	const ids = [...new Set(anilistIds)];

	const [listed, unmatched] = await Promise.all([
		db
			.select({
				anilistId: providerEpisodes.anilistId,
				numbers: sql<unknown>`jsonb_path_query_array(${providerEpisodes.units}, '$[*].number ? (@.type() == "number")')`,
			})
			.from(providerEpisodes)
			.where(
				and(
					inArray(providerEpisodes.anilistId, ids),
					eq(providerEpisodes.provider, aniKoto.id),
					sql`jsonb_typeof(${providerEpisodes.units}) = 'array'`,
				),
			),
		db
			.select({
				anilistId: providerMapping.anilistId,
			})
			.from(providerMapping)
			.where(
				and(
					inArray(providerMapping.anilistId, ids),
					eq(providerMapping.provider, aniKoto.id),
					isNull(providerMapping.providerMediaId),
				),
			),
	]);

	return {
		carried: new Set(
			listed.flatMap((entry) =>
				z
					.array(z.number())
					.parse(entry.numbers)
					.map((number) => anilistKey(entry.anilistId, number)),
			),
		),
		lookedUp: new Set([...listed, ...unmatched].map((entry) => entry.anilistId)),
	};
};

/**
 * AniKoto's highest playable episode number, or null until it carries numbered
 * episodes. Matching and stored layouts use this before AniList's broadcast count.
 */
export const playableCount = async (anilistId: number): Promise<number | null> => {
	const stored = await getStoredUnits([anilistId], [aniKoto.id]);

	const numbers = stored
		.flatMap((entry) => entry.units.map((unit) => unit.number))
		.filter((number) => Number.isInteger(number) && number > 0);

	if (numbers.length > 0) {
		return Math.max(...numbers);
	}

	return null;
};

/**
 * AniKoto's titles of an entry's episodes, by episode number; empty until it
 * carries the entry. Matching pairs specials by them (see `alignWithPlayback`).
 */
export const playableTitles = async (anilistId: number): Promise<Map<number, string>> => {
	const stored = await getStoredUnits([anilistId], [aniKoto.id]);

	return new Map(stored.flatMap((entry) => entry.units.map((unit) => [unit.number, unit.title])));
};

/**
 * Whether a series lists an episode: AniKoto, the source of truth for which
 * episodes exist, carries it. An episode TMDB has no details for yet is
 * listed with what AniList knows, and gains its title, overview and still
 * once TMDB writes them (see `refreshEpisodeDetails`).
 *
 * Until AniKoto has been looked up for the series' entry, the episode counts
 * as available once {@link isReleased} says it has been released.
 */
export const isAvailable = (
	title: ReleaseSchedule & {
		anilistId: number;
	},
	episode: EpisodeListingRow,
	onAniKoto: AniKotoEpisodes,
	now = new Date(),
) => {
	if (onAniKoto.lookedUp.has(title.anilistId)) {
		return onAniKoto.carried.has(anilistKey(title.anilistId, episode.number));
	}

	return isReleased(title, episode, now);
};

/**
 * Whether an episode has aired but is still to come out: AniList says it
 * aired, the series does not list it yet (see {@link isAvailable}), and
 * it is the one AniKoto gets next, being the first or following an episode
 * AniKoto carries.
 *
 * That last part leaves out an episode AniKoto skipped while carrying later
 * ones, and the episodes of an entry it has never carried any of. How long
 * the episode stays awaited is up to {@link expectedRelease}.
 */
export const isAwaited = (
	title: ReleaseSchedule & {
		anilistId: number;
	},
	episode: EpisodeListingRow,
	onAniKoto: AniKotoEpisodes,
	now = new Date(),
) => {
	if (episode.airedAt === null) {
		return false;
	}

	const isNext =
		episode.number === 1 || onAniKoto.carried.has(anilistKey(title.anilistId, episode.number - 1));

	return episode.airedAt <= now && isNext && !isAvailable(title, episode, onAniKoto, now);
};

/**
 * When an awaited episode (see {@link isAwaited}) is expected to
 * come out: the later of AniList's broadcast time and AnimeSchedule's time
 * for it, which is its subbed stream where there is one and its broadcast
 * otherwise. AnimeSchedule's is later for a stream that follows the
 * broadcast, and for an episode that was put off.
 *
 * @param scheduledAt - AnimeSchedule's time, or `null` when its timetable
 *   does not have the episode.
 * @returns `null` once that time is more than 12 hours ago: the episode did
 *   not come out around when it was expected, and no longer counts as coming.
 */
export const expectedRelease = (airedAt: Date, scheduledAt: Date | null, now = new Date()) => {
	/**
	 * How long after an episode is expected it is still waited for. AniKoto has
	 * most subs within about an hour of when they are expected, and those of
	 * long-running shows hours later; one it does not have by then stops
	 * counting as coming.
	 */
	const releaseGraceMs = 12 * hour;

	let expected = airedAt;

	if (scheduledAt && scheduledAt > airedAt) {
		expected = scheduledAt;
	}

	if (now.getTime() < expected.getTime() + releaseGraceMs) {
		return expected;
	}

	return null;
};
