import { and, inArray, ne } from "drizzle-orm";

import { db } from "../../database/client";
import { series } from "../../database/schema/series";
import type { SeriesCard } from "../../models/series";
import { toCards } from "../../series/queries";

export class Cards {
	readonly #cards: Map<string, SeriesCard>;

	constructor(cards: Map<string, SeriesCard>) {
		this.#cards = cards;
	}

	static async load(seriesIds: readonly string[]): Promise<Cards> {
		if (seriesIds.length > 0) {
			const rows = await db
				.select()
				.from(series)
				// A title TMDB does not list shows another's artwork, which was never judged for it.
				.where(and(inArray(series.id, [...seriesIds]), ne(series.kind, "standalone")));

			return new Cards(await toCards(rows));
		}

		return new Cards(new Map());
	}

	get(id: string): SeriesCard | undefined {
		return this.#cards.get(id);
	}

	showable(id: string): boolean {
		const card = this.#cards.get(id);

		return card !== undefined && !!card.backdrop_url && !!card.logo_url && card.audio.length > 0;
	}
}
