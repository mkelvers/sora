import { and, eq, sql } from "drizzle-orm";

import { db } from "../../database/client";
import { anikotoSeries, providerMapping } from "../../database/schema/playback";

/** Series of AniKoto's catalogue, as the mirror stores them. */
export class Rows {
	/** The ID AniKoto's mappings are stored under in `provider_mapping`. */
	static readonly provider = "anikoto";

	readonly #rows: (typeof anikotoSeries.$inferInsert)[];

	constructor(rows: (typeof anikotoSeries.$inferInsert)[]) {
		this.#rows = rows;
	}

	/** Stores the series in the mirror; returns how many were stored. */
	async store() {
		const rows = this.#rows;

		if (rows.length === 0) {
			return 0;
		}

		await db
			.insert(anikotoSeries)
			.values(rows)
			.onConflictDoUpdate({
				set: {
					anilistId: sql`excluded.anilist_id`,
					episodes: sql`excluded.episodes`,
					format: sql`excluded.format`,
					malId: sql`excluded.mal_id`,
					rating: sql`excluded.rating`,
					title: sql`excluded.title`,
					titles: sql`excluded.titles`,
					updatedAt: sql`excluded.updated_at`,
					year: sql`excluded.year`,
				},
				target: anikotoSeries.anikotoId,
			});
		await this.#dropContradicted();

		return rows.length;
	}

	/**
	 * Drops mappings that AniKoto's own IDs now contradict, as when it later files a split cour
	 * as its own series.
	 * Stored matches are otherwise trusted for 30 days.
	 */
	async #dropContradicted() {
		const named = this.#rows.flatMap((row) => {
			if (row.anilistId === null || row.anilistId === undefined) {
				return [];
			}

			return [sql`(${row.anilistId}::int, ${String(row.anikotoId)}::text)`];
		});

		if (named.length === 0) {
			return;
		}

		await db.delete(providerMapping).where(
			and(
				eq(providerMapping.provider, Rows.provider),
				sql`exists (
        select 1 from (values ${sql.join(named, sql`, `)}) as named(anilist_id, anikoto_id)
        where named.anilist_id = ${providerMapping.anilistId}
          and named.anikoto_id <> ${providerMapping.providerMediaId}
      )`,
				sql`exists (
        select 1 from ${anikotoSeries}
        where ${anikotoSeries.anikotoId}::text = ${providerMapping.providerMediaId}
          and ${anikotoSeries.anilistId} is not null
          and ${anikotoSeries.anilistId} <> ${providerMapping.anilistId}
      )`,
			),
		);
	}
}
