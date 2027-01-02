import { hour } from "@sora/shared";
import type { HttpClient } from "anime-sdk";
import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	max,
	ne,
	notExists,
	notInArray,
	or,
	sql,
} from "drizzle-orm";
import { z } from "zod";

import { db } from "../../database/client";
import {
	anikotoSeries,
	episodeDub,
	providerEpisodes,
	providerMapping,
} from "../../database/schema/playback";
import { Rows } from "./rows";
import { apiUrl, namesAnotherAnime } from "./search";
import { Series } from "./series";

const CatalogPageSchema = z.object({
	data: z.array(z.json()),
	pagination: z.object({
		page: z.number().int(),
		total_pages: z.number().int().nonnegative(),
	}),
});

/** A series AniKoto changed, as its catalogue listing gives it. */
export interface AniKotoChange {
	anikotoId: number;
	/** The AniList entry AniKoto files the series under, when it says. */
	anilistId: number | null;
	updatedAt: Date;
}

export const aniKotoCatalog = {
	async dropMisfiled(limit: number): Promise<number[]> {
		return await db.transaction(async (tx) => {
			const misfiled = await tx
				.select({
					anilistId: providerMapping.anilistId,
					mediaId: providerMapping.providerMediaId,
				})
				.from(providerMapping)
				.innerJoin(
					anikotoSeries,
					sql`${anikotoSeries.anikotoId}::text = ${providerMapping.providerMediaId}`,
				)
				.where(
					and(
						eq(providerMapping.provider, Rows.provider),
						or(
							and(
								eq(providerMapping.method, "title"),
								ne(anikotoSeries.anilistId, providerMapping.anilistId),
							),
							and(eq(providerMapping.method, "id"), namesAnotherAnime(providerMapping.anilistId)),
						),
					),
				)
				.orderBy(asc(providerMapping.anilistId))
				.limit(limit);

			if (misfiled.length === 0) {
				return [];
			}

			const dropped = await tx
				.delete(providerMapping)
				.where(
					and(
						eq(providerMapping.provider, Rows.provider),
						or(
							inArray(
								providerMapping.anilistId,
								misfiled.map((row) => row.anilistId),
							),
							// Later parts counted their first episode from the wrong match.
							and(
								eq(providerMapping.method, "continuation"),
								inArray(
									providerMapping.providerMediaId,
									misfiled.flatMap((row) => row.mediaId ?? []),
								),
							),
						),
					),
				)
				.returning({
					anilistId: providerMapping.anilistId,
				});

			const ids = dropped.map((row) => row.anilistId);

			// The episodes and dubs of the wrong show go too, or the stored list is never looked up
			// again and its dubs hide or fake new ones.
			await tx
				.delete(providerEpisodes)
				.where(
					and(
						eq(providerEpisodes.provider, Rows.provider),
						inArray(providerEpisodes.anilistId, ids),
					),
				);
			await tx.delete(episodeDub).where(inArray(episodeDub.anilistId, ids));

			return ids;
		});
	},

	async recentChanges(http: HttpClient, since: Date): Promise<AniKotoChange[]> {
		/** Catalogue pages {@link aniKotoCatalog.recentChanges} reads at most, 20 series each. */
		const recentPageLimit = 5;

		const changes: AniKotoChange[] = [];

		const readPage = async (page: number): Promise<void> => {
			const response = await http.get(`${apiUrl}/recent-anime?page=${page}`);
			const body = await response.json();

			const rows = CatalogPageSchema.parse(body).data.flatMap((item) => new Series(item).row ?? []);

			await new Rows(rows).store();
			changes.push(
				...rows.map((row) => ({
					anikotoId: row.anikotoId,
					anilistId: row.anilistId ?? null,
					updatedAt: row.updatedAt,
				})),
			);

			const oldest = rows.at(-1);

			const more = oldest && oldest.updatedAt >= since && page < recentPageLimit;

			if (more) {
				await readPage(page + 1);
			}
		};

		await readPage(1);

		return changes;
	},

	async sync(
		http: HttpClient,
		options: {
			full: boolean;
			signal?: AbortSignal;
		},
	) {
		/**
		 * An incremental sync re-reads series changed this long before the newest
		 * one stored, so a series AniKoto updated while a sync was paging through
		 * its catalogue is not skipped. Paging takes seconds, and AniKoto changes
		 * about 50 series a day, so this rarely costs a second page.
		 */
		const syncOverlapMs = 2 * hour;

		const [
			{ newest } = {
				newest: null,
			},
		] = await db
			.select({
				newest: max(anikotoSeries.updatedAt),
			})
			.from(anikotoSeries);

		const full = options.full || newest === null;
		let cutoff: Date | null = null;

		if (newest !== null) {
			cutoff = new Date(newest.getTime() - syncOverlapMs);
		}

		const seen: number[] = [];
		let allRead = true;
		let pages = 0;
		let stored = 0;

		const readPage = async (
			page: number,
		): Promise<{
			pages: number;
			stored: number;
		}> => {
			const response = await http.get(`${apiUrl}/recent-anime?page=${page}`, {
				signal: options.signal,
			});

			const listing = CatalogPageSchema.parse(await response.json());
			pages += 1;

			const rows = listing.data.flatMap((item) => {
				const { row } = new Series(item);
				allRead &&= row !== null;

				if (row) {
					return [row];
				}

				return [];
			});

			seen.push(...rows.map((row) => row.anikotoId));
			stored += await new Rows(rows).store();

			const isLastPage = page >= listing.pagination.total_pages || listing.data.length === 0;
			const isCaughtUp = !full && cutoff !== null && rows.every((row) => row.updatedAt < cutoff);

			if (isLastPage || isCaughtUp) {
				// A series that failed to parse was not seen, but may still be listed.
				const complete = full && isLastPage && allRead;

				if (complete) {
					await db.delete(anikotoSeries).where(notInArray(anikotoSeries.anikotoId, seen));
					// Mappings to series AniKoto no longer lists are dropped, so the next
					// look finds the anime's entry again. AniKoto re-files a title under a
					// new series and removes the old one or the new one (Rascal Does Not
					// Dream of a Sister Venturing Out was re-matched to a series that no
					// longer exists), and a mapping to a series the mirror dropped is
					// otherwise trusted for 30 days with no episodes behind it.
					await db.delete(providerMapping).where(
						and(
							eq(providerMapping.provider, Rows.provider),
							isNotNull(providerMapping.providerMediaId),
							notExists(
								db
									.select({
										one: sql`1`,
									})
									.from(anikotoSeries)
									.where(
										sql`${anikotoSeries.anikotoId}::text = ${providerMapping.providerMediaId}`,
									),
							),
						),
					);
				}

				return {
					pages,
					stored,
				};
			}

			return await readPage(page + 1);
		};

		return await readPage(1);
	},
};
