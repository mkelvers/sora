import { and, eq, inArray } from "drizzle-orm";

import type { MediaFormat, MediaStatus } from "../anilist/graphql.generated";
import { formatAllowed, seriesAllowed } from "../catalog/visibility";
import { db } from "../database/client";
import { animeSearch } from "../database/schema/catalog";
import { series } from "../database/schema/series";
import { isNamedAfter } from "./franchise";
import { FranchiseWalk } from "./franchise-walk";
import { byStartDate } from "./queries";
import { officialTitle } from "./shown-title";

export class CatchUp {
	/** What a franchise starts with: a show or a film, rather than a special or an OVA. */
	static readonly #openingFormats = new Set<MediaFormat>(["TV", "MOVIE"]);

	readonly #anilistId: number;

	constructor(anilistId: number) {
		this.#anilistId = anilistId;
	}

	async start() {
		/** The statuses of a title that is out. */
		const released: MediaStatus[] = ["FINISHED", "RELEASING"];

		const { ids: franchise, crossovers, apart } = await new FranchiseWalk(this.#anilistId).reach();

		if (franchise.length === 0) {
			return null;
		}

		const rows = await db
			.select({
				format: animeSearch.format,
				officialTitle,
				series,
			})
			.from(series)
			.leftJoin(animeSearch, eq(animeSearch.anilistId, series.anilistId))
			.where(
				and(
					inArray(series.anilistId, franchise),
					inArray(series.status, released),
					formatAllowed(animeSearch.format),
					seriesAllowed,
				),
			);

		const earliestOf = (candidates: typeof rows) => {
			const opening = candidates.filter(
				(row) => row.format !== null && CatchUp.#openingFormats.has(row.format),
			);

			let chosen = candidates;

			if (opening.length > 0) {
				chosen = opening;
			}

			const [earliest] = byStartDate(chosen.map((row) => row.series));

			return chosen.find((row) => row.series === earliest);
		};

		// A crossover shares the universe, not the story, so catching up never
		// starts there unless the franchise's own earliest title is named after it.
		// A title reached only across a spin-off tells another story, and never does.
		const own = rows.filter(
			(row) => !crossovers.has(row.series.anilistId) && !apart.has(row.series.anilistId),
		);

		let pool = rows;

		if (own.length > 0) {
			pool = own;
		}

		const start = earliestOf(pool);

		if (!start) {
			return null;
		}

		const named = rows.filter(
			(row) =>
				crossovers.has(row.series.anilistId) &&
				isNamedAfter(start.officialTitle, row.officialTitle),
		);

		if (named.length > 0) {
			return earliestOf([...own, ...named])?.series ?? null;
		}

		return start.series;
	}
}
