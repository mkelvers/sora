import { z } from "zod";

import type { MediaRelation } from "../anilist/graphql.generated";
import { toCard } from "../catalog/models/anime";
import type { AnimeCard, AnimeStatus } from "../catalog/models/anime";
import { fuzzyDate } from "../catalog/models/text";
import { mayGainEpisodes, catalog } from "../catalog/queries/anime";
import { UnknownAnimeError } from "../errors";
import { getLogoPath, imageUrl } from "../tmdb/resources";
import type { TmdbMovie, TmdbShow } from "../tmdb/resources";
import { franchiseRelations, idsRelatedBy, loadByIds } from "./entries";
import { playableCount } from "./episodes";
import { LaidOutEpisode } from "./laid-out-episode";
import { Mapper } from "./mapper";
import { mappedEpisodes } from "./mapping";
import { MatchedTitle } from "./matched-title";
import type { EpisodeLink } from "./matching";
import { Overview } from "./overview";
import { shownTitles } from "./shown-title";
import type { TmdbName } from "./shown-title";

/**
 * Identifies the TMDB title an AniList entry was matched to:
 *
 * - `tv:` a TMDB show, which every season of the show is matched to;
 * - `movie:` a TMDB film;
 * - `anilist:` the entry itself, when TMDB does not list it.
 */
export type SeriesKey = `tv:${number}` | `movie:${number}` | `anilist:${number}`;

/**
 * - `tv`: an entry TMDB lists in a show, such as a season or an OVA.
 * - `movie`: an entry TMDB lists as a film.
 * - `standalone`: an entry TMDB does not list.
 */
export type SeriesKind = "tv" | "movie" | "standalone";

/** One episode of a laid-out series. */
export interface SeriesEpisode {
	/** The episode's number in its AniList entry, from 1. */
	number: number;
	title: string | null;
	overview: string | null;
	/** `YYYY-MM-DD`. */
	airDate: string | null;
	runtimeMinutes: number | null;
	stillUrl: string | null;
	/** The TMDB episode this is, when TMDB lists it. */
	tmdb: {
		seasonNumber: number;
		episodeNumber: number;
	} | null;
}

/** An AniList entry laid out as a series from AniList and TMDB, ready to be stored. */
export interface SeriesLayout {
	anilistId: number;
	key: SeriesKey;
	kind: SeriesKind;
	title: string;
	/** TMDB's synopsis where it describes the entry, else AniList's. */
	overview: string | null;
	/** AniList's cover of the entry, which tells one season from another. */
	posterUrl: string | null;
	/** TMDB's backdrop of the show or film, or AniList's banner when TMDB has none. */
	backdropUrl: string | null;
	/** TMDB's English or textless logo; `null` when TMDB has none. */
	logoUrl: string | null;
	/** First air or release date: `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`. */
	startDate: string | null;
	status: AnimeStatus | null;
	episodes: SeriesEpisode[];
	/** False when playable compilations use different numbers from AniList's broadcast shorts. */
	useAniListAirings: boolean;
	/** The entries AniList relates the entry to inside its franchise, in AniList's order. */
	related: {
		anilistId: number;
		relation: MediaRelation;
	}[];
	/** When its data began to be read; a change from then on may be missing from it. */
	laidOutAt: Date;
	/** The entry's announced upcoming episode. */
	nextAiring: {
		episode: number;
		/** ISO 8601 timestamp. */
		airingAt: string;
	} | null;
	/**
	 * Whether the entry may still gain episodes. The airing scheduler must
	 * then follow it, since its checks are what lay the series out again as
	 * it airs.
	 */
	mayGainEpisodes: boolean;
}

export const parseKey = (key: string) =>
	z
		.tuple([z.enum(["tv", "movie", "anilist"]), z.coerce.number().int().positive()])
		.parse(key.split(":"));

export const layoutEpisodes = (
	card: Pick<AnimeCard, "episodes" | "nextEpisode" | "durationMinutes"> & {
		playbackEpisodes?: number | null;
	},
	links: readonly EpisodeLink[],
	show: Pick<TmdbShow, "episodes"> | null,
	movie: Pick<
		TmdbMovie,
		"title" | "overview" | "release_date" | "runtime" | "backdrop_path"
	> | null,
): SeriesEpisode[] => {
	const tmdbEpisodes = new Map(
		(show?.episodes ?? []).map((episode) => [
			`${episode.season_number}:${episode.episode_number}`,
			episode,
		]),
	);

	const linked = new Map(links.map((link) => [link.anilistEpisode, link]));
	let aired = links.length;

	if (card.nextEpisode) {
		aired = card.nextEpisode.number - 1;
	}

	const count =
		card.playbackEpisodes ??
		Math.max(card.episodes ?? aired, ...links.map((link) => link.anilistEpisode), 1);

	return Array.from(
		{
			length: count,
		},
		(_, index) => {
			const number = index + 1;
			const link = linked.get(number);

			let tmdb: TmdbShow["episodes"][number] | null = null;

			if (link) {
				tmdb = tmdbEpisodes.get(`${link.seasonNumber}:${link.episodeNumber}`) ?? null;
			}

			let film: typeof movie = null;

			if (number === 1 && count === 1) {
				film = movie;
			}

			return new LaidOutEpisode(number, tmdb, film, card.durationMinutes).episode;
		},
	);
};

export const layOut = async (anilistId: number): Promise<SeriesLayout> => {
	const loaded = await loadByIds([anilistId]);
	const entry = loaded.get(anilistId);

	if (!entry) {
		throw new UnknownAnimeError(anilistId);
	}

	const mapping = await new Mapper(entry).resolve();
	// After the mapping, which would otherwise look newer than its own layout and have it done again.
	const laidOutAt = new Date();
	const storedCards = await catalog.cards([anilistId]);

	const card = {
		...(storedCards.get(anilistId) ?? toCard(entry)),
		playbackEpisodes: await playableCount(anilistId),
	};

	const links = mappedEpisodes(mapping);
	const { key, movie, show } = await new MatchedTitle(anilistId, mapping).load();
	const [kind, tmdbId] = parseKey(key);
	const episodes = layoutEpisodes(card, links, show, movie);
	let shownKind: SeriesKind = "standalone";
	let logoUrl: string | null = null;
	let tmdb: TmdbName | null = null;

	if (show) {
		tmdb = {
			kind: "tv",
			name: show.name,
			season: mapping.seasonNumber,
		};
	}

	if (movie) {
		tmdb = {
			kind: "movie",
			name: movie.title,
			season: null,
		};
	}

	// The search index has AniList's latest titles; a stored card can be months old.
	const shown = await shownTitles.of([
		{
			anilistId,
			near: idsRelatedBy(entry, new Set<MediaRelation>(["SEQUEL", "PREQUEL"])),
			tmdb,
		},
	]);

	if (kind !== "anilist") {
		shownKind = kind;
		logoUrl = imageUrl(await getLogoPath(kind, tmdbId), "w500");
	}

	let startDate: string | null = null;

	if (entry.startDate) {
		startDate = fuzzyDate(entry.startDate);
	}

	return {
		anilistId,
		backdropUrl:
			imageUrl(show?.backdropPath ?? movie?.backdrop_path ?? null, "original") ?? card.bannerUrl,
		episodes,
		key,
		kind: shownKind,
		laidOutAt,
		logoUrl,
		mayGainEpisodes: mayGainEpisodes(entry, new Date()),
		nextAiring: card.nextEpisode && {
			airingAt: card.nextEpisode.airingAt,
			episode: card.nextEpisode.number,
		},
		overview: await new Overview(entry, links, show, movie, episodes.length).text(),
		posterUrl: imageUrl(movie?.poster_path ?? null, "w780") ?? card.coverUrl,
		related: (entry.relations?.edges ?? []).flatMap((edge) => {
			const node = edge?.node;

			if (node?.type !== "ANIME" || !edge?.relationType) {
				return [];
			}

			if (franchiseRelations.has(edge.relationType)) {
				return [
					{
						anilistId: node.id,
						relation: edge.relationType,
					},
				];
			}

			return [];
		}),
		startDate,
		status: card.status,
		title: shown.get(anilistId) ?? card.title.display,
		useAniListAirings: mapping.method !== "compilation",
	};
};
