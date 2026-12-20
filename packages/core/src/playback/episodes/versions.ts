import { attempt } from "@sora/shared";

import { catalog } from "../../catalog/queries/anime";
import { UnknownAnimeError, UpstreamUnavailableError } from "../../errors";
import { InFlight } from "../../in-flight";
import type { ContentLanguage } from "../../models/series";
import { scheduleEpisodeLookups } from "../../scheduler/queue";
import { anilistKey } from "../../series/episodes";
import type { LocatedEpisode } from "../../series/episodes";
import type { StreamProvider } from "../providers/provider";
import { servedLocale, providers } from "../providers/registry";
import { getProviderUnits, getStoredLanguages, getStoredUnits } from "./episodes";
import type { ProviderUnit, StoredUnits } from "./episodes";

/** What listing versions reads, asks, and queues through; tests pass their own. */
export interface VersionDependencies {
	providers: readonly StreamProvider[];
	getAnime: typeof catalog.anime;
	getStoredLanguages: typeof getStoredLanguages;
	getStoredUnits: typeof getStoredUnits;
	getProviderUnits: typeof getProviderUnits;
	scheduleEpisodeLookups: typeof scheduleEpisodeLookups;
}

const live: VersionDependencies = {
	getAnime: catalog.anime,
	getProviderUnits,
	getStoredLanguages,
	getStoredUnits,
	providers,
	scheduleEpisodeLookups,
};

/**
 * One way to watch an episode: its {@link ContentLanguage} and, for sub and
 * dub, whose language it is in.
 */
export interface EpisodeVersion {
	language: ContentLanguage;
	/**
	 * BCP 47 language of a dub's audio or of a sub's subtitles, such as `en`
	 * for an English dub. `null` for raw, which keeps the original audio and
	 * has no subtitles.
	 */
	locale: string | null;
}

/** An episode as a provider lists it, with the provider that lists it. */
export interface ListedUnit {
	source: Pick<StreamProvider, "locale" | "listsLanguages">;
	unit: ProviderUnit;
}

/** Dub is preferred, then sub, then raw. */
const languageOrder: Record<ContentLanguage, number> = {
	dub: 0,
	raw: 2,
	sub: 1,
};

export const offered = (listings: readonly ListedUnit[]): EpisodeVersion[] => {
	const versions = new Map<string, EpisodeVersion>();

	for (const { source, unit } of listings) {
		if (!source.listsLanguages) {
			continue;
		}

		for (const language of unit.languages ?? []) {
			let locale: string | null = source.locale;

			if (language === "raw") {
				locale = null;
			}

			const version = {
				language,
				locale,
			};

			versions.set(`${version.language}:${version.locale}`, version);
		}
	}

	return [...versions.values()].toSorted(
		(left, right) =>
			languageOrder[left.language] - languageOrder[right.language] ||
			(left.locale ?? "").localeCompare(right.locale ?? ""),
	);
};

export const languagesOf = (versions: readonly EpisodeVersion[]): ContentLanguage[] => [
	...new Set(versions.map((version) => version.language)),
];

/** Episode lists stored for one anime. */
interface AnimeListings {
	listings: ListedUnit[];
	/** Whether some provider that lists languages has not been looked up yet. */
	pending: boolean;
}

class Listings {
	/**
	 * First lookups in flight, keyed by AniList ID, so listings made while one
	 * is running wait on it instead of starting another.
	 */
	static readonly #inFlight = new InFlight<number, StoredUnits[]>();

	readonly #dependencies: VersionDependencies;

	constructor(dependencies: VersionDependencies) {
		this.#dependencies = dependencies;
	}

	get sources() {
		return this.#dependencies.providers.filter(
			(source) => source.listsLanguages && source.locale === servedLocale,
		);
	}

	async read(
		anilistIds: readonly number[],
		options: {
			lookUpUnknown: boolean;
			/** Card backfills run after listings a viewer is waiting on. */
			priority?: "current" | "waiting";
		},
	): Promise<Map<number, AnimeListings>> {
		const { sources } = this;
		const dependencies = this.#dependencies;
		const ids = [...new Set(anilistIds)];

		const stored = await dependencies.getStoredUnits(
			ids,
			sources.map((source) => source.id),
		);

		if (options.lookUpUnknown) {
			const neverLookedUp = ids.filter(
				(anilistId) => !stored.some((entry) => entry.anilistId === anilistId),
			);

			for (const found of await Promise.all(
				neverLookedUp.map((anilistId) => this.#lookUp(anilistId, sources)),
			)) {
				stored.push(...found);
			}
		}

		const byId = new Map(
			ids.map((anilistId): [number, AnimeListings] => {
				const found = sources.map((source) => ({
					source,
					units: stored.find(
						(entry) => entry.anilistId === anilistId && entry.provider === source.id,
					)?.units,
				}));

				return [
					anilistId,
					{
						listings: found.flatMap(({ source, units }) =>
							(units ?? []).map((unit) => ({
								source,
								unit,
							})),
						),
						pending: found.some(({ units }) => units === undefined),
					},
				];
			}),
		);

		await dependencies.scheduleEpisodeLookups(
			[...byId].flatMap(([anilistId, listed]) => {
				if (listed.pending) {
					return [anilistId];
				}

				return [];
			}),
			options.priority ?? "waiting",
		);

		return byId;
	}

	#lookUp(anilistId: number, sources: readonly StreamProvider[]): Promise<StoredUnits[]> {
		return Listings.#inFlight.run(anilistId, async () => {
			const anime = await attempt(
				this.#dependencies.getAnime(anilistId),
				UnknownAnimeError,
				UpstreamUnavailableError,
			);

			if (anime.error) {
				return [];
			}

			const found = await Promise.all(
				sources.map(async (provider) => {
					const { data, error } = await attempt(
						this.#dependencies.getProviderUnits(anime.data, provider),
					);

					if (error) {
						console.warn(
							`${provider.id} could not list the episodes of anime ${anilistId}: ${error.message}`,
						);

						return [];
					}

					return [
						{
							anilistId,
							provider: provider.id,
							units: data,
						},
					];
				}),
			);

			return found.flat();
		});
	}
}

export const watchable = async (
	episode: Pick<LocatedEpisode, "anilistId" | "number">,
	dependencies: VersionDependencies = live,
): Promise<EpisodeVersion[]> => {
	const listings = await new Listings(dependencies).read([episode.anilistId], {
		lookUpUnknown: true,
	});

	const listed = listings.get(episode.anilistId);

	return offered(listed?.listings.filter(({ unit }) => unit.number === episode.number) ?? []);
};

export const fillerOf = (listings: readonly ListedUnit[]): boolean | null => {
	const flags = listings.flatMap(({ unit }) => {
		if (unit.isFiller === null) {
			return [];
		}

		return [unit.isFiller];
	});

	if (flags.length === 0) {
		return null;
	}

	return flags.includes(true);
};

/** What the providers say about one AniList episode. */
export interface EpisodeListing {
	/** See {@link languagesOf}; `null` while the episode is not known yet. */
	languages: ContentLanguage[] | null;
	/** See {@link fillerOf}; also `null` while the episode is not known yet. */
	isFiller: boolean | null;
}

export const findListings = async (
	episodes: readonly {
		anilistId: number;
		episode: number;
	}[],
	dependencies: VersionDependencies = live,
): Promise<Map<string, EpisodeListing>> => {
	const listingsById = await new Listings(dependencies).read(
		episodes.map((episode) => episode.anilistId),
		{
			lookUpUnknown: false,
		},
	);

	const found = new Map<string, EpisodeListing>();

	for (const { anilistId, episode } of episodes) {
		const listed = listingsById.get(anilistId);
		const listings = listed?.listings.filter(({ unit }) => unit.number === episode) ?? [];
		const versions = offered(listings);
		const isKnown = !!listed && !(versions.length === 0 && listed.pending);
		const key = anilistKey(anilistId, episode);

		if (!isKnown) {
			found.set(key, {
				isFiller: null,
				languages: null,
			});

			continue;
		}

		found.set(key, {
			isFiller: fillerOf(listings),
			languages: languagesOf(versions),
		});
	}

	return found;
};

export const findAnimeLanguages = async (
	anilistIds: readonly number[],
	dependencies: VersionDependencies = live,
): Promise<Map<number, ContentLanguage[]>> => {
	const { sources } = new Listings(dependencies);
	const ids = [...new Set(anilistIds)];

	const stored = await dependencies.getStoredLanguages(
		ids,
		sources.map((source) => source.id),
	);

	const looked = new Map<number, Set<string>>();
	const offering = new Map<number, Set<ContentLanguage>>();

	for (const entry of stored) {
		looked.set(entry.anilistId, (looked.get(entry.anilistId) ?? new Set()).add(entry.provider));
		offering.set(
			entry.anilistId,
			new Set([...(offering.get(entry.anilistId) ?? []), ...entry.languages]),
		);
	}

	await dependencies.scheduleEpisodeLookups(
		ids.filter((anilistId) => sources.some((source) => !looked.get(anilistId)?.has(source.id))),
		"current",
	);

	return new Map(
		ids.map((anilistId) => [
			anilistId,
			[...(offering.get(anilistId) ?? [])].toSorted(
				(left, right) => languageOrder[left] - languageOrder[right],
			),
		]),
	);
};
