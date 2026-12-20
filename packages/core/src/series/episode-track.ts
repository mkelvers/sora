import type { TmdbEpisode } from "../tmdb/resources";

/** Identifies one TMDB episode of a show. */
export interface TmdbEpisodeRef {
	seasonNumber: number;
	episodeNumber: number;
}

export class EpisodeTrack {
	readonly #episodes: readonly TmdbEpisode[];

	constructor(episodes: readonly TmdbEpisode[]) {
		this.#episodes = episodes;
	}

	get regular(): TmdbEpisode[] {
		return this.#episodes.filter((episode) => episode.season_number > 0);
	}

	get specials(): TmdbEpisode[] {
		return this.#episodes.filter((episode) => episode.season_number === 0);
	}

	get medianRuntime(): number | null {
		const runtimes = this.#episodes
			.values()
			.map((episode) => episode.runtime)
			.filter((runtime): runtime is number => runtime !== null && runtime > 0)
			.toArray()
			.toSorted((left, right) => left - right);

		return runtimes[Math.floor(runtimes.length / 2)] ?? null;
	}

	position(ref: TmdbEpisodeRef): number {
		return this.#episodes.findIndex(
			(episode) =>
				episode.season_number === ref.seasonNumber && episode.episode_number === ref.episodeNumber,
		);
	}

	after(ref: TmdbEpisodeRef): number | null {
		const index = this.position(ref);

		if (index === -1) {
			return null;
		}

		return index + 1;
	}

	links(first = 1): (TmdbEpisodeRef & {
		anilistEpisode: number;
	})[] {
		return this.#episodes.map((episode, offset) => ({
			anilistEpisode: first + offset,
			episodeNumber: episode.episode_number,
			seasonNumber: episode.season_number,
		}));
	}

	canonicalIn(show: readonly TmdbEpisode[]): boolean {
		const episodes = this.#episodes;
		const identities = new Set(episodes.map((episode) => episode.id));

		return (
			identities.size === episodes.length &&
			episodes.every((episode) =>
				show.some(
					(known) =>
						known.id === episode.id &&
						known.season_number === episode.season_number &&
						known.episode_number === episode.episode_number,
				),
			)
		);
	}
}
