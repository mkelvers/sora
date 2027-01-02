import { inArray } from "drizzle-orm";

import { toDetails } from "../catalog/models/anime";
import type { AnimeFormat } from "../catalog/models/anime";
import { isVisibleFormat } from "../catalog/visibility";
import { db } from "../database/client";
import { anime as animeTable } from "../database/schema/catalog";
import type { series } from "../database/schema/series";
import type { ContentLanguage, SeriesCard } from "../models/series";
import { findAnimeLanguages } from "../playback/episodes/versions";
import { ShownArtwork } from "./shown-artwork";

type SeriesRow = typeof series.$inferSelect;

export class Cards {
	static readonly #formatNames: Record<AnimeFormat, string> = {
		MOVIE: "Movie",
		MUSIC: "Music",
		ONA: "ONA",
		OVA: "OVA",
		SPECIAL: "Special",
		TV: "Series",
		TV_SHORT: "Short",
	};

	static readonly #statusNames = new Map<string, string>(
		Object.entries({
			NOT_YET_RELEASED: "Upcoming",
			RELEASING: "Airing",
		}),
	);

	readonly #rows: readonly SeriesRow[];
	readonly #listed: ReadonlyMap<string, readonly unknown[]>;
	readonly #includeHiddenIds: readonly string[];

	constructor(
		rows: readonly SeriesRow[],
		listed: ReadonlyMap<string, readonly unknown[]>,
		includeHiddenIds: readonly string[] = [],
	) {
		this.#rows = rows;
		this.#listed = listed;
		this.#includeHiddenIds = includeHiddenIds;
	}

	static #card(
		row: SeriesRow,
		known: {
			artwork: ReturnType<ShownArtwork["of"]>;
			audio: ContentLanguage[];
			details: ReturnType<typeof toDetails> | undefined;
			episodeCount: number;
		},
	): SeriesCard {
		const { artwork, audio, details, episodeCount } = known;
		const format = details?.format;

		// A card's line of year, format, and status.
		const line = [
			row.startDate?.slice(0, 4),
			format && Cards.#formatNames[format],
			row.status && Cards.#statusNames.get(row.status),
		]
			.filter(Boolean)
			.join(" · ");

		let year: number | null = null;

		if (row.startDate) {
			year = Number(row.startDate.slice(0, 4));
		}

		return {
			audio,
			...artwork,
			details: line,
			episode_count: episodeCount,
			format: details?.format ?? null,
			genres: details?.genres ?? [],
			id: row.id,
			kind: row.kind,
			overview: row.overview ?? details?.description ?? null,
			score: details?.score ?? null,
			status: row.status,
			title: row.title,
			year,
		};
	}

	async build(): Promise<Map<string, SeriesCard>> {
		const rows = this.#rows;
		const anilistIds = rows.map((row) => row.anilistId);

		const [stored, languages, artwork] = await Promise.all([
			db
				.select({
					anilistId: animeTable.anilistId,
					media: animeTable.media,
				})
				.from(animeTable)
				.where(inArray(animeTable.anilistId, anilistIds)),
			findAnimeLanguages(anilistIds),
			ShownArtwork.load(rows),
		]);

		const anime = new Map(stored.map((row) => [row.anilistId, toDetails(row.media)]));
		const order: ContentLanguage[] = ["dub", "sub", "raw"];

		return new Map(
			rows.flatMap((row) => {
				const details = anime.get(row.anilistId);

				if (!isVisibleFormat(details?.format) && !this.#includeHiddenIds.includes(row.id)) {
					return [];
				}

				const audio = new Set(languages.get(row.anilistId));

				return [
					[
						row.id,
						Cards.#card(row, {
							artwork: artwork.of(row),
							audio: order.filter((language) => audio.has(language)),
							details,
							episodeCount: this.#listed.get(row.id)?.length ?? 0,
						}),
					] as const,
				];
			}),
		);
	}
}
