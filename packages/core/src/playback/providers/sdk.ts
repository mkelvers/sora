import type { BaseProvider, IContentUnit, IMediaMetadata, MappingResolution } from "anime-sdk";

import type { Anime } from "../../catalog/models/anime";
import type { ContentLanguage } from "../../models/series";
import { bestSimilarity } from "../../series/matching";
import type { ProviderEpisode, ProviderMatch, ProviderStream, StreamProvider } from "./provider";

/** What this asks of an `anime-sdk` provider; the SDK's providers fit. */
export type SdkProvider = Pick<BaseProvider, "id" | "fetchContentUnits" | "resolveStream">;

/** What this asks of `anime-sdk`'s mapping client, which fits. */
export interface ProviderMapping<TProvider extends SdkProvider = BaseProvider> {
	resolveProviderMediaId: (
		metadata: IMediaMetadata,
		provider: TProvider,
	) => Promise<MappingResolution | null>;
}

/** What a provider serves, which `anime-sdk` does not describe. */
export interface ProviderTraits {
	/** See {@link StreamProvider.locale}. */
	locale: string;
	/** See {@link StreamProvider.listsLanguages}. */
	listsLanguages: boolean;
}

export const acceptsTitleMatch = (anime: Anime, matchedTitle: string, listed: number) => {
	/** How many episodes more than the anime's count a provider's list may have. */
	const episodeCountTolerance = 3;

	/** The least a provider's title may resemble the anime's for a title match. */
	const minimumTitleSimilarity = 0.78;

	const titles = [
		anime.title.english,
		anime.title.romaji,
		anime.title.native,
		...anime.synonyms,
	].flatMap((title) => {
		if (title) {
			return [title];
		}

		return [];
	});

	if (
		bestSimilarity(titles, [matchedTitle], {
			sameNumbers: true,
		}) < minimumTitleSimilarity
	) {
		return false;
	}

	if (anime.episodes === null) {
		return true;
	}

	// A longer list is a whole series holding this entry, and would number the episodes wrong.
	return listed <= anime.episodes + episodeCountTolerance;
};

export const toEpisode = (unit: IContentUnit): ProviderEpisode => ({
	addedAt: null,
	id: unit.id,
	isFiller: unit.isFiller ?? null,
	languages: unit.availableLanguages ?? null,
	number: unit.number,
	title: unit.title,
});

export class SdkStreamProvider<
	TProvider extends SdkProvider = BaseProvider,
> implements StreamProvider {
	readonly id: string;
	readonly locale: string;
	readonly listsLanguages: boolean;

	protected readonly sdk: TProvider;
	private readonly mapping: ProviderMapping<TProvider>;

	constructor(sdk: TProvider, mapping: ProviderMapping<TProvider>, traits: ProviderTraits) {
		this.sdk = sdk;
		this.mapping = mapping;
		this.id = sdk.id;
		this.locale = traits.locale;
		this.listsLanguages = traits.listsLanguages;
	}

	async findMedia(anime: Anime): Promise<ProviderMatch | null> {
		// The anime in the shape `anime-sdk`'s mapping client matches on: titles
		// and synonyms for fuzzy search, year and episode count as discriminators,
		// and AniList/MAL IDs for exact lookups.
		let startYear: number | undefined;

		if (anime.startDate) {
			startYear = Number(anime.startDate.slice(0, 4));
		}

		const metadata: IMediaMetadata = {
			catalogType: "ANIME",
			episodeCount: anime.episodes ?? undefined,
			format: anime.format ?? undefined,
			id: `anilist:${anime.id}`,
			mappings: {
				anilist: anime.id,
				mal: anime.malId ?? undefined,
			},
			providerId: "anilist",
			synonyms: anime.synonyms,
			title: {
				english: anime.title.english ?? undefined,
				native: anime.title.native ?? undefined,
				romaji: anime.title.romaji ?? undefined,
			},
			year: anime.seasonYear ?? startYear,
		};

		const resolution = await this.mapping.resolveProviderMediaId(metadata, this.sdk);

		if (!resolution) {
			return null;
		}

		// A title search can return an earlier season, which would play the wrong episodes.
		if (resolution.method === "fuzzy") {
			const units = await this.sdk.fetchContentUnits(`${this.id}:${resolution.rawMediaId}`);

			if (!acceptsTitleMatch(anime, resolution.matchedTitle, units.length)) {
				return null;
			}
		}

		return {
			episodeOffset: 0,
			matchedTitle: resolution.matchedTitle,
			mediaId: resolution.rawMediaId,
			method: resolution.method,
		};
	}

	async listEpisodes(mediaId: string): Promise<ProviderEpisode[]> {
		const units = await this.sdk.fetchContentUnits(`${this.id}:${mediaId}`);

		return units.map(toEpisode);
	}

	async resolveStream(episodeId: string, language: ContentLanguage): Promise<ProviderStream> {
		const resolved = await this.sdk.resolveStream(episodeId, language);

		if (resolved.type !== "video") {
			throw new Error("No video streams returned");
		}

		// Some providers answer a dub request with their Japanese-audio sub.
		const streams = resolved.streams.filter(
			(stream) => stream.language === undefined || stream.language === language,
		);

		if (streams.length === 0) {
			throw new Error("No video streams returned");
		}

		return {
			skipSegments: [],
			videos: streams.map((stream) => {
				let format: "hls" | "mp4" = "mp4";

				if (stream.isHLS) {
					format = "hls";
				}

				return {
					format,
					headers: stream.headers ?? {},
					mirrors: [],
					quality: stream.quality,
					subtitles: (stream.subtitles ?? []).map((track) => ({
						format: track.format ?? null,
						label: track.label,
						language: track.language,
						url: track.url,
					})),
					url: stream.sourceUrl,
				};
			}),
		};
	}
}

export const rawEpisodeId = (id: string, episodeId: string) => {
	const prefix = `${id}:`;

	if (episodeId.startsWith(prefix)) {
		return episodeId.slice(prefix.length);
	}

	return episodeId;
};
