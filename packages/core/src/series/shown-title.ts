import { sql } from "drizzle-orm";
import { z } from "zod";

import { sqlConnection } from "../database/client";
import { animeSearch } from "../database/schema/catalog";
import { series } from "../database/schema/series";
import { Name } from "./name";
import { storedTitles, storeTitles, titleSources } from "./sql/shown-titles.generated";
import { TitleText } from "./title-text";

/** The TMDB title an entry is matched to. */
export interface TmdbName {
	kind: "tv" | "movie";
	/** Its English name, or its original one when TMDB has no English name. */
	name: string;
	/** The season of the entry's first episode; 0 is the specials, null is unknown. */
	season: number | null;
}

/** An entry to find the shown title of. */
export interface NamedEntry {
	anilistId: number;
	/** Its prequels and sequels, for an entry whose relations are not stored yet. */
	near?: readonly number[];
	tmdb?: TmdbName | null;
}

export interface TitleSources {
	/** AniList's official English title. */
	english: string | null;
	romaji: string | null;
	native: string | null;
	synonyms: readonly string[];
	/** The official English titles of every entry its prequels and sequels lead to. */
	relatives: readonly string[];
	/** How many of those entries started before it. */
	predecessors: number;
	tmdb: TmdbName | null;
}

/**
 * AniList's own title of a series, without the synonym it may be shown by.
 * Needs the series' search entry joined.
 */
export const officialTitle = sql<string>`coalesce(${animeSearch.english}, ${animeSearch.romaji}, ${animeSearch.native}, ${series.title})`;

export class ShownTitle {
	// AniList does not say what language a synonym is in, so "Blue Box Temporada 3" must not pass.
	static readonly #qualifier =
		/^(?:\d+(?:st|nd|rd|th)?|s\d+|[ivx]+|first|second|third|fourth|fifth|sixth|seventh|final|the|season|series|part|cour|movie|film|ova|oad|ona|specials?|extras?|episodes?|mini|anime|pilot)$/u;

	readonly #sources: TitleSources;

	constructor(sources: TitleSources) {
		this.#sources = sources;
	}

	get text() {
		const { english, native, romaji } = this.#sources;

		return english ?? this.#confirmedSynonym ?? romaji ?? native;
	}

	static #isQualifier(text: string) {
		return new TitleText(text).normalized
			.split(" ")
			.every((word) => ShownTitle.#qualifier.test(word));
	}

	static #showOf(title: string) {
		const words = title.split(/\s+/u);

		while (words.length > 0 && ShownTitle.#isQualifier(words.at(-1) ?? "")) {
			words.pop();
		}

		return words.join(" ");
	}

	get #confirmedSynonym() {
		const { relatives, romaji, synonyms, tmdb } = this.#sources;
		const tmdbName = new TitleText(tmdb?.name ?? "").normalized;

		// The romaji title is then its English name too.
		if (romaji !== null && new TitleText(romaji).normalized === tmdbName) {
			return null;
		}

		const latin = synonyms.filter((synonym) => !/(?!\p{Script=Latin})\p{L}/u.test(synonym));

		const exact = latin.find(
			(synonym) =>
				this.#ownsTmdbName &&
				new TitleText(synonym).normalized === tmdbName &&
				this.#hasOwnNumbers(synonym),
		);

		if (exact !== undefined) {
			return exact;
		}

		const names = [...relatives];

		if (tmdb?.kind === "tv") {
			names.push(tmdb.name);
		}

		// A romaji title that starts with the English name already, such as
		// "MARRIAGETOXIN 2nd Season", gains nothing from a synonym.
		const shows = names.flatMap((name) => {
			const show = ShownTitle.#showOf(name);

			if (new TitleText(show).normalized === "" || new Name(romaji ?? "").without(show) !== null) {
				return [];
			}

			return [show];
		});

		return (
			latin.find((synonym) =>
				shows.some((show) => {
					const rest = new Name(synonym).without(show);

					return (
						rest !== null &&
						ShownTitle.#isQualifier(rest) &&
						(this.#hasOwnNumbers(synonym) || this.#hasOwnNumbers(rest)) &&
						this.#isNumberKnown(rest)
					);
				}),
			) ?? null
		);
	}

	// TMDB names a show once for all its seasons and specials.
	get #ownsTmdbName() {
		const { predecessors, tmdb } = this.#sources;

		return tmdb?.kind === "movie" || (tmdb?.season !== 0 && predecessors === 0);
	}

	get #ownNumbers() {
		return [this.#sources.romaji, this.#sources.native].flatMap((title) => {
			const { numbers } = new TitleText(title ?? "");

			if (numbers === "") {
				return [];
			}

			return [numbers];
		});
	}

	#hasOwnNumbers(name: string) {
		const own = this.#ownNumbers;

		return own.length === 0 || own.includes(new TitleText(name).numbers);
	}

	#isNumberKnown(rest: string) {
		const { predecessors, tmdb } = this.#sources;
		const { numbers } = new TitleText(rest);

		if (numbers === "" || this.#ownNumbers.length > 0) {
			return true;
		}

		// Without a number in AniList's own titles, its place among the seasons must give the same one.
		const places = [tmdb?.season ?? 0];

		if (predecessors > 0) {
			places.push(predecessors + 1);
		}

		return places.some((place) => place > 0 && numbers === String(place));
	}
}

export const shownTitles = {
	async of(entries: readonly NamedEntry[]): Promise<Map<number, string>> {
		if (entries.length === 0) {
			return new Map();
		}

		const rows = await titleSources.run(
			{
				entries: JSON.stringify(
					entries.map(({ anilistId, near = [] }) => ({
						anilistId,
						near,
					})),
				),
			},
			sqlConnection,
		);

		const tmdbOf = new Map(entries.map((entry) => [entry.anilistId, entry.tmdb ?? null]));

		return new Map(
			rows.flatMap(({ anilistId, synonyms, ...names }) => {
				const title = new ShownTitle({
					...names,
					synonyms: z.array(z.string()).parse(synonyms),
					tmdb: tmdbOf.get(anilistId) ?? null,
				}).text;

				if (title === null) {
					return [];
				}

				return [[anilistId, title] as const];
			}),
		);
	},

	async refresh(): Promise<number> {
		const stored = await storedTitles.run(undefined, sqlConnection);

		const shown = await shownTitles.of(
			stored.map(({ anilistId, tmdbKind, tmdbName, tmdbSeason }) => {
				let tmdb: TmdbName | null = null;

				if (tmdbKind !== null && tmdbName !== null) {
					tmdb = {
						kind: tmdbKind,
						name: tmdbName,
						season: tmdbSeason,
					};
				}

				return {
					anilistId,
					tmdb,
				};
			}),
		);

		const changed = stored.flatMap(({ anilistId, title }) => {
			const current = shown.get(anilistId);

			if (current === undefined || current === title) {
				return [];
			}

			return [
				{
					anilistId,
					title: current,
				},
			];
		});

		if (changed.length > 0) {
			await storeTitles.run(
				{
					titles: JSON.stringify(changed),
				},
				sqlConnection,
			);
		}

		return changed.length;
	},
};
