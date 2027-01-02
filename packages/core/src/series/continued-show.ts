import { sqlConnection } from "../database/client";
import { Name } from "./name";
import { continuedShows } from "./sql/continued-shows.generated";
import type { IContinuedShowsResult } from "./sql/continued-shows.generated";

/** A TMDB show that an entry TMDB does not list yet is a later part of, with its artwork. */
export type ContinuedShow = Pick<
	IContinuedShowsResult,
	| "backdropUrl"
	| "backdropUrlOverride"
	| "logoOffsetX"
	| "logoOffsetY"
	| "logoScale"
	| "logoUrl"
	| "logoUrlOverride"
>;

/** AniList's titles of an entry, always in the same order of languages. */
type Titles = readonly (string | null)[];

/** AniList's titles of every entry of a show. */
export class ShowTitles {
	readonly #entries: readonly Titles[];

	constructor(entries: readonly Titles[]) {
		this.#entries = entries;
	}

	#names(language: number) {
		const titles = this.#entries.flatMap((entry) => entry[language] ?? []);
		const names = new Set(titles.map((title) => new Name(title).story));

		// Seasons told apart by subtitles alone, such as Ascendance of a Bookworm's,
		// share only what stands before it. A single entry's subtitle may be all
		// that tells its show from another.
		const beforeSubtitle = Map.groupBy(
			titles.filter((title) => title.includes(": ")),
			(title) => title.slice(0, title.indexOf(": ")),
		);

		for (const [name, sharing] of beforeSubtitle) {
			if (sharing.length > 1) {
				names.add(name);
			}
		}

		return [...names];
	}

	/** Whether the show's name begins one of the entry's titles. */
	cover(entry: Titles) {
		return entry.some((title, language) => {
			if (!title) {
				return false;
			}

			return this.#names(language).some((name) => {
				const rest = new Name(title).without(name);

				// A title that only adds a year, such as Bono Bono (2016), is a remake's.
				return rest !== null && !/^\d{4}\)?$/u.test(rest);
			});
		});
	}
}

/** The show each entry continues, by AniList ID; only entries TMDB does not list have one. */
export const findContinuedShows = async (
	anilistIds: readonly number[],
): Promise<Map<number, ContinuedShow>> => {
	if (anilistIds.length === 0) {
		return new Map();
	}

	const rows = await continuedShows.run(
		{
			anilistIds,
		},
		sqlConnection,
	);

	const found = new Map<number, ContinuedShow>();

	// Nearest first, so the first show an entry is named after is the one it continues.
	for (const candidates of Map.groupBy(rows, (row) => `${row.anilistId}:${row.key}`).values()) {
		const [nearest] = candidates;

		if (!nearest || found.has(nearest.anilistId)) {
			continue;
		}

		const show = new ShowTitles(
			candidates.map((row) => [row.showRomaji, row.showEnglish, row.showNative]),
		);

		// AniList also calls an entry the sequel of another show's, such as Fist of
		// the North Star of Fist of the Blue Sky, whose artwork would be wrong.
		if (show.cover([nearest.romaji, nearest.english, nearest.native])) {
			found.set(nearest.anilistId, nearest);
		}
	}

	return found;
};
