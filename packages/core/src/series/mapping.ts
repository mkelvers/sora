import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "../database/client";
import { tmdbHint, tmdbMapping } from "../database/schema/series";
import type { EpisodeLink } from "./matching";

/**
 * Raise this when a change to matching can move a stored mapping. The scheduler then matches
 * every one again.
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
	 * Marks outdated mappings to be matched again and returns their entries. Each keeps its
	 * episodes until then.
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
