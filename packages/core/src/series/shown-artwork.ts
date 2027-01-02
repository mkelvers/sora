import { inArray } from "drizzle-orm";

import { db } from "../database/client";
import { noArtwork, titleArtwork } from "../database/schema/series";
import type { series } from "../database/schema/series";
import { findContinuedShows } from "./continued-show";
import type { ContinuedShow } from "./continued-show";

type SeriesRow = typeof series.$inferSelect;

type TitleArtwork = typeof titleArtwork.$inferSelect;

/**
 * The artwork of series as readers see it. An entry TMDB does not list, such
 * as a season just announced, shows that of the show it continues, as it will
 * once TMDB lists it. Looked up on each read, so it follows the show's artwork
 * and ends with the entry's own match.
 */
export class ShownArtwork {
	readonly #chosen: ReadonlyMap<string, TitleArtwork>;
	readonly #shows: ReadonlyMap<number, ContinuedShow>;

	constructor(
		chosen: ReadonlyMap<string, TitleArtwork>,
		shows: ReadonlyMap<number, ContinuedShow>,
	) {
		this.#chosen = chosen;
		this.#shows = shows;
	}

	static async load(rows: readonly SeriesRow[]): Promise<ShownArtwork> {
		const keys = [...new Set(rows.map((row) => row.key))];
		const unlisted = rows.filter((row) => row.kind === "standalone");

		const [chosen, shows] = await Promise.all([
			db.select().from(titleArtwork).where(inArray(titleArtwork.key, keys)),
			findContinuedShows(unlisted.map((row) => row.anilistId)),
		]);

		return new ShownArtwork(new Map(chosen.map((row) => [row.key, row])), shows);
	}

	static #image(override: string | null, laidOut: string | null) {
		if (override === noArtwork) {
			return null;
		}

		return override ?? laidOut;
	}

	static #placement(title: TitleArtwork | undefined, show: ContinuedShow | undefined) {
		const isPlaced =
			title &&
			(title.logoUrlOverride !== null ||
				title.logoScale !== 1 ||
				title.logoOffsetX !== 0 ||
				title.logoOffsetY !== 0);

		let placement: Pick<ContinuedShow, "logoOffsetX" | "logoOffsetY" | "logoScale"> | undefined =
			show;

		if (isPlaced) {
			placement = title;
		}

		return {
			logo_offset_x: placement?.logoOffsetX ?? 0,
			logo_offset_y: placement?.logoOffsetY ?? 0,
			logo_scale: placement?.logoScale ?? 1,
		};
	}

	of(row: SeriesRow) {
		const title = this.#chosen.get(row.key);
		const show = this.#shows.get(row.anilistId);

		return {
			...ShownArtwork.#placement(title, show),
			backdrop_url: ShownArtwork.#image(
				title?.backdropUrlOverride ?? show?.backdropUrlOverride ?? null,
				show?.backdropUrl ?? row.backdropUrl,
			),
			logo_url: ShownArtwork.#image(
				title?.logoUrlOverride ?? show?.logoUrlOverride ?? null,
				show?.logoUrl ?? row.logoUrl,
			),
			poster_url: ShownArtwork.#image(row.posterUrlOverride, row.posterUrl),
		};
	}
}
