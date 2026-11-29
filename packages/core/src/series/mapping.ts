import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "../database/client";
import { tmdbHint, tmdbMapping } from "../database/schema/series";
import type { EpisodeLink } from "./matching";

/**
 * The version of the matching `Mapper` does, kept as `tmdbMapping.version`.
 * Raise it when a change to matching can move a stored mapping: a mapping an
 * older version made is never fresh, and the scheduler matches every one
 * again over the following days; see {@link mappings.expireOutdated}.
 *
 * 2 pairs specials with the titles AniKoto plays them under (see
 * `alignWithPlayback`); 1 is every mapping made before versions were kept.
 */
export const matchingVersion = 2;

/** A stored AniList-to-TMDB mapping; `tmdbId` is `null` when no match was found. */
export type TmdbMapping = typeof tmdbMapping.$inferSelect;

/**
 * The episode links of a TV mapping, validated because they come from a
 * JSON column. A malformed value reads as no links.
 */
export const mappedEpisodes = (mapping: TmdbMapping): EpisodeLink[] => {
	const EpisodeLinksSchema = z.array(
		z.object({
			anilistEpisode: z.number().int(),
			episodeNumber: z.number().int(),
			seasonNumber: z.number().int(),
		}),
	);

	const parsed = EpisodeLinksSchema.safeParse(mapping.episodes);

	if (parsed.success) {
		return parsed.data;
	}

	return [];
};

export const mappings = {
	/**
	 * Marks an entry's stored mapping to be matched again on its next layout,
	 * as when TMDB may have started to list an entry it did not match.
	 */
	async expire(anilistId: number) {
		await db
			.update(tmdbMapping)
			.set({
				resolvedAt: new Date(0),
			})
			.where(eq(tmdbMapping.anilistId, anilistId));
	},

	/**
	 * Marks the stored mappings of `anilistIds` to be matched again, as when
	 * their TMDB hints changed. A mapping already at one of its entry's hinted
	 * titles is kept, since a hint cannot move it elsewhere.
	 *
	 * @returns The entries whose mappings were marked.
	 */
	async expireAgainstHints(anilistIds: readonly number[]): Promise<number[]> {
		if (anilistIds.length === 0) {
			return [];
		}

		const expired = await db
			.update(tmdbMapping)
			.set({
				resolvedAt: new Date(0),
			})
			.where(
				and(
					inArray(tmdbMapping.anilistId, [...anilistIds]),
					sql`not exists (
          select 1 from ${tmdbHint}
          where ${tmdbHint.anilistId} = ${tmdbMapping.anilistId}
            and (
              (${tmdbMapping.mediaType} = 'tv' and ${tmdbHint.showId} = ${tmdbMapping.tmdbId})
              or (${tmdbMapping.mediaType} = 'movie' and ${tmdbMapping.tmdbId} = any(${tmdbHint.movieIds}))
            )
        )`,
				),
			)
			.returning({
				anilistId: tmdbMapping.anilistId,
			});

		return expired.map((row) => row.anilistId);
	},

	/**
	 * Marks up to `limit` mappings an older version of the matching made (see
	 * {@link matchingVersion}) to be matched again, lowest AniList ID first.
	 * Each keeps its episodes until it is matched again. One already marked is
	 * left for whatever lays it out next, so repeated calls work through them
	 * all even when a match fails.
	 *
	 * @returns The entries whose mappings were marked.
	 */
	async expireOutdated(limit: number): Promise<number[]> {
		const expiredAt = new Date(0);

		const outdated = db
			.select({
				anilistId: tmdbMapping.anilistId,
			})
			.from(tmdbMapping)
			.where(and(lt(tmdbMapping.version, matchingVersion), gt(tmdbMapping.resolvedAt, expiredAt)))
			.orderBy(asc(tmdbMapping.anilistId))
			.limit(limit);

		const expired = await db
			.update(tmdbMapping)
			.set({
				resolvedAt: expiredAt,
			})
			.where(inArray(tmdbMapping.anilistId, outdated))
			.returning({
				anilistId: tmdbMapping.anilistId,
			});

		return expired.map((row) => row.anilistId);
	},
};
