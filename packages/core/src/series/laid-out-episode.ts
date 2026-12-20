import type { TmdbMovie, TmdbShow } from "../tmdb/resources";
import { imageUrl } from "../tmdb/resources";
import type { SeriesEpisode } from "./series";

export class LaidOutEpisode {
	readonly #number: number;
	readonly #tmdb: TmdbShow["episodes"][number] | null;
	readonly #film: Pick<
		TmdbMovie,
		"title" | "overview" | "release_date" | "runtime" | "backdrop_path"
	> | null;
	readonly #durationMinutes: number | null;

	constructor(
		number: number,
		tmdb: TmdbShow["episodes"][number] | null,
		film: Pick<
			TmdbMovie,
			"title" | "overview" | "release_date" | "runtime" | "backdrop_path"
		> | null,
		durationMinutes: number | null,
	) {
		this.#number = number;
		this.#tmdb = tmdb;
		this.#film = film;
		this.#durationMinutes = durationMinutes;
	}

	get episode(): SeriesEpisode {
		const tmdb = this.#tmdb;
		const own = this.#own;
		const filmic = this.#filmic;

		return {
			airDate: own.airDate ?? filmic.airDate,
			number: this.#number,
			overview: own.overview ?? filmic.overview,
			runtimeMinutes: own.runtimeMinutes ?? filmic.runtimeMinutes ?? this.#durationMinutes,
			stillUrl: imageUrl(own.stillPath ?? filmic.stillPath, "original"),
			title: own.title ?? filmic.title,
			tmdb: tmdb && {
				episodeNumber: tmdb.episode_number,
				seasonNumber: tmdb.season_number,
			},
		};
	}

	get #own() {
		const tmdb = this.#tmdb;

		return {
			airDate: tmdb?.air_date ?? null,
			overview: tmdb?.overview ?? null,
			runtimeMinutes: tmdb?.runtime ?? null,
			stillPath: tmdb?.still_path ?? null,
			title: tmdb?.name ?? null,
		};
	}

	get #filmic() {
		const film = this.#film;

		return {
			airDate: film?.release_date ?? null,
			overview: film?.overview ?? null,
			runtimeMinutes: film?.runtime ?? null,
			stillPath: film?.backdrop_path ?? null,
			title: film?.title ?? null,
		};
	}
}
