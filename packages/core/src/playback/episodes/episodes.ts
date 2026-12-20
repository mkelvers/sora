import { and, inArray, isNull } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import type { Anime } from "../../catalog/models/anime";
import { db } from "../../database/client";
import { providerEpisodes, providerMapping } from "../../database/schema/playback";
import type { ContentLanguage } from "../../models/series";
import type { ProviderEpisode, StreamProvider } from "../providers/provider";
import { aniKoto, servedLocale } from "../providers/registry";
import { servesDub, withConfirmedDubs } from "../streams/dub-audio";
import { Listing, ProviderUnitsSchema } from "./listing";
import { getProviderMedia } from "./mapping";

/**
 * An episode as a provider lists it, numbered as the anime numbers it: a part
 * the provider files under its prequel counts from 1.
 */
export type ProviderUnit = ProviderEpisode;

/**
 * Cuts `units` at a jump past AniList's total: a provider once listed an "Episode 192" for a
 * film.
 * A list that runs on without a jump is kept, since providers file several entries under one
 * series.
 */
export const withoutStrays = <TUnit extends { number: number }>(
	units: readonly TUnit[],
	anime: Pick<Anime, "episodes" | "status">,
): TUnit[] => {
	/**
	 * How far past the end of a finished anime a provider's episode numbers may
	 * jump before the rest are taken for strays.
	 */
	const strayGap = 10;

	const { episodes: total, status } = anime;

	if (status !== "FINISHED" || total === null) {
		return [...units];
	}

	const stray = units.findIndex(
		(unit, index) =>
			unit.number > total && unit.number - (units[index - 1]?.number ?? 0) > strayGap,
	);

	if (stray === -1) {
		return [...units];
	}

	return units.slice(0, stray);
};

/**
 * Fetches and stores a provider's episode list. A new dub is kept only once it plays in the
 * served locale.
 * `retryUnmatched` searches again despite a recent failed match, for anime that may have just
 * premiered.
 */
export const refreshProviderUnits = async (
	anime: Anime,
	provider: StreamProvider,
	options: {
		retryUnmatched: boolean;
	},
): Promise<ProviderUnit[]> => {
	const media = await getProviderMedia(anime, provider, options);

	if (!media) {
		return [];
	}

	const { mediaId, episodeOffset } = media;
	const listedUnits = await provider.listEpisodes(mediaId);

	const mapped: ProviderUnit[] = listedUnits
		// A part filed under its prequel's series keeps only its own episodes,
		// numbered from 1; a later part may follow them in the same series.
		.filter(
			(unit) =>
				episodeOffset === 0 ||
				(unit.number > episodeOffset &&
					(anime.episodes === null || unit.number <= episodeOffset + anime.episodes)),
		)
		.map((unit) => ({
			addedAt: unit.addedAt,
			id: unit.id,
			isFiller: unit.isFiller,
			languages: unit.languages,
			number: unit.number - episodeOffset,
			title: unit.title,
		}))
		.toSorted((left, right) => left.number - right.number);

	const listing = new Listing(anime.id, provider.id);
	const previous = await listing.stored();
	let units = withoutStrays(mapped, anime);

	if (provider.listsLanguages) {
		units = await withConfirmedDubs(units, previous, async (unit) => {
			const confirmed = await servesDub(provider, unit.id);

			if (!confirmed) {
				console.warn(
					`${provider.id} lists a dub of anime ${anime.id} episode ${unit.number} that does not play in ${servedLocale}`,
				);
			}

			return confirmed;
		});
	}

	const values = {
		fetchedAt: new Date(),
		units,
	};

	if (provider.id === aniKoto.id) {
		await listing.recordDubs(units, previous, values.fetchedAt);
	}

	await db
		.insert(providerEpisodes)
		.values({
			anilistId: anime.id,
			provider: provider.id,
			...values,
		})
		.onConflictDoUpdate({
			set: values,
			target: [providerEpisodes.anilistId, providerEpisodes.provider],
		});

	return units;
};

/**
 * Served as stored; the airing scheduler refreshes it. Empty when the provider doesn't carry the
 * anime.
 */
export const getProviderUnits = async (
	anime: Anime,
	provider: StreamProvider,
): Promise<ProviderUnit[]> => {
	const stored = await new Listing(anime.id, provider.id).stored();

	if (stored) {
		return stored;
	}

	return refreshProviderUnits(anime, provider, {
		retryUnmatched: false,
	});
};

/** What is stored about one provider's episodes of one anime. */
export interface StoredUnits {
	anilistId: number;
	provider: string;
	/** The provider's episode list, empty when the provider does not carry the anime. */
	units: ProviderUnit[];
}

/** What is stored about the languages one provider's episodes of one anime are offered in. */
export interface StoredLanguages {
	anilistId: number;
	provider: string;
	/** Empty when the provider does not carry the anime. */
	languages: ContentLanguage[];
}

/**
 * A provider with no entry for an anime hasn't been looked up yet. One that doesn't carry it has
 * no languages.
 */
export const getStoredLanguages = async (
	anilistIds: readonly number[],
	providers: readonly string[],
): Promise<StoredLanguages[]> => {
	if (anilistIds.length === 0 || providers.length === 0) {
		return [];
	}

	const ids = [...new Set(anilistIds)];

	const [listed, unmatched] = await Promise.all([
		db
			.select({
				anilistId: providerEpisodes.anilistId,
				languages: providerEpisodes.languages,
				provider: providerEpisodes.provider,
			})
			.from(providerEpisodes)
			.where(
				and(
					inArray(providerEpisodes.anilistId, ids),
					inArray(providerEpisodes.provider, [...providers]),
				),
			),
		db
			.select({
				anilistId: providerMapping.anilistId,
				provider: providerMapping.provider,
			})
			.from(providerMapping)
			.where(
				and(
					inArray(providerMapping.anilistId, ids),
					isNull(providerMapping.providerMediaId),
					inArray(providerMapping.provider, [...providers]),
				),
			),
	]);

	return [
		...listed,
		...unmatched.map((row) => ({
			...row,
			languages: [],
		})),
	];
};

/**
 * Reads the stored episode lists of the given anime, without asking any
 * provider. A provider missing for an anime has not been looked up yet, or
 * its stored list is outdated; {@link getProviderUnits} fills it in.
 *
 * @param providers - Reads only these providers' lists, which skips parsing the others.
 */
export const getStoredUnits = async (
	anilistIds: readonly number[],
	providers?: readonly string[],
): Promise<StoredUnits[]> => {
	if (anilistIds.length === 0) {
		return [];
	}

	const ids = [...new Set(anilistIds)];
	let listedProvider: SQL | undefined;
	let unmatchedProvider: SQL | undefined;

	if (providers) {
		listedProvider = inArray(providerEpisodes.provider, [...providers]);
		unmatchedProvider = inArray(providerMapping.provider, [...providers]);
	}

	const [listed, unmatched] = await Promise.all([
		db
			.select()
			.from(providerEpisodes)
			.where(and(inArray(providerEpisodes.anilistId, ids), listedProvider)),
		db
			.select({
				anilistId: providerMapping.anilistId,
				provider: providerMapping.provider,
			})
			.from(providerMapping)
			.where(
				and(
					inArray(providerMapping.anilistId, ids),
					isNull(providerMapping.providerMediaId),
					unmatchedProvider,
				),
			),
	]);

	return [
		...listed.flatMap((row) => {
			const units = ProviderUnitsSchema.safeParse(row.units);

			if (units.success) {
				return [
					{
						anilistId: row.anilistId,
						provider: row.provider,
						units: units.data,
					},
				];
			}

			return [];
		}),
		...unmatched.map((row) => ({
			...row,
			units: [],
		})),
	];
};
