import { inArray } from "drizzle-orm";

import { db } from "../database/client";
import { noArtwork, titleArtwork } from "../database/schema/series";
import type { series } from "../database/schema/series";

type SeriesRow = typeof series.$inferSelect;

type TitleArtwork = typeof titleArtwork.$inferSelect;

/** The artwork of series as readers see it: what was chosen for them, else what was laid out. */
export class ShownArtwork {
	readonly #chosen: ReadonlyMap<string, TitleArtwork>;

	constructor(chosen: ReadonlyMap<string, TitleArtwork>) {
		this.#chosen = chosen;
	}

	static async load(rows: readonly SeriesRow[]): Promise<ShownArtwork> {
		const keys = [...new Set(rows.map((row) => row.key))];
		const chosen = await db.select().from(titleArtwork).where(inArray(titleArtwork.key, keys));

		return new ShownArtwork(new Map(chosen.map((row) => [row.key, row])));
	}

	static #image(override: string | null, laidOut: string | null) {
		if (override === noArtwork) {
			return null;
		}

		return override ?? laidOut;
	}

	of(row: SeriesRow) {
		const title = this.#chosen.get(row.key);

		return {
			backdrop_url: ShownArtwork.#image(title?.backdropUrlOverride ?? null, row.backdropUrl),
			logo_offset_x: title?.logoOffsetX ?? 0,
			logo_offset_y: title?.logoOffsetY ?? 0,
			logo_scale: title?.logoScale ?? 1,
			logo_url: ShownArtwork.#image(title?.logoUrlOverride ?? null, row.logoUrl),
			poster_url: ShownArtwork.#image(row.posterUrlOverride, row.posterUrl),
		};
	}
}
