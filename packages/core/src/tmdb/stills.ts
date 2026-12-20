import { attempt, defined } from "@sora/shared";
import { eq } from "drizzle-orm";

import { config } from "../config";
import { db } from "../database/client";
import { episodeStill } from "../database/schema/series";
import { UpstreamUnavailableError } from "../errors";
import { Frame } from "./frame";
import type { TmdbEpisode, TmdbImage } from "./resources";
import { loadStillModel, stillModel } from "./still-model";
import { StillRank } from "./still-rank";

/** No language comes first, because TMDB gives one to art with a logo or text on it. */
export const bestFirst = (stills: readonly TmdbImage[], defaultPath: string | null): TmdbImage[] =>
	stills.toSorted((left, right) => {
		const leftTier = new StillRank(left).tier;
		const rightTier = new StillRank(right).tier;

		for (const [index, value] of leftTier.entries()) {
			if (value !== rightTier[index]) {
				return value - defined(rightTier[index]);
			}
		}

		return (
			right.vote_average - left.vote_average ||
			Number(right.file_path === defaultPath) - Number(left.file_path === defaultPath) ||
			right.width - left.width
		);
	});

/** The share of the frame that black bars take up: `0.12` for a 2.35:1 picture in a 16:9 frame. */
export const blackBars = async (image: Buffer): Promise<number> => {
	const frame = await Frame.of(image);

	return frame.bars;
};

/** Whether {@link blackBars} finds bars thick enough to see. */
export const hasBlackBars = async (image: Buffer): Promise<boolean> => {
	/** Bars thinner than this share of the frame are not seen, and not counted. */
	const thinnestBar = 0.02;

	return (await blackBars(image)) >= thinnestBar;
};

/** CLIP, loaded on first use; a load that fails is forgotten, so the next still tries again. */
class Classifier {
	/** The one the process shares, so the model loads once. */
	static readonly shared = new Classifier();

	#loading: ReturnType<typeof loadStillModel> | null = null;

	/** @throws {UpstreamUnavailableError} when the model cannot be loaded. */
	async load() {
		this.#loading ??= loadStillModel(config.stillModelDir);
		const loaded = await attempt(this.#loading);

		if (loaded.error) {
			this.#loading = null;
			throw new UpstreamUnavailableError(`could not load ${stillModel}: ${loaded.error.message}`, {
				cause: loaded.error,
				retryAfterMs: null,
			});
		}

		return loaded.data;
	}
}

/**
 * CLIP reads stylised lettering that OCR doesn't. It misses a logo over a scene, which
 * `bestFirst` catches by language.
 * @throws {UpstreamUnavailableError} when the model cannot be loaded.
 */
export const showsText = async (image: Buffer): Promise<boolean> => {
	/** Measured on 1,323 stills. Bleach's title card of episode 18, the hardest, gets 0.79. */
	const sceneShare = 0.8;

	const classify = await Classifier.shared.load();

	return (await classify(image)) < sceneShare;
};

/**
 * Gives each episode the still stored for it by `stills.choose`, in place of
 * TMDB's own pick, and none when none was fit to show. An episode with
 * nothing stored keeps TMDB's pick until one is.
 */
export const withChoices = async (
	showId: number,
	episodes: TmdbEpisode[],
): Promise<TmdbEpisode[]> => {
	const chosen = await db.select().from(episodeStill).where(eq(episodeStill.showId, showId));

	const paths = new Map(
		chosen.map((row) => [`${row.seasonNumber}:${row.episodeNumber}`, row.path]),
	);

	return episodes.map((episode) => {
		const key = `${episode.season_number}:${episode.episode_number}`;

		if (paths.has(key)) {
			return {
				...episode,
				still_path: paths.get(key) ?? null,
			};
		}

		return episode;
	});
};
