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

export const blackBars = async (image: Buffer): Promise<number> => {
	const frame = await Frame.of(image);

	return frame.bars;
};

export const hasBlackBars = async (image: Buffer): Promise<boolean> => {
	/** Bars thinner than this share of the frame are not seen, and not counted. */
	const thinnestBar = 0.02;

	return (await blackBars(image)) >= thinnestBar;
};

class Classifier {
	/** The one the process shares, so the model loads once. */
	static readonly shared = new Classifier();

	#loading: ReturnType<typeof loadStillModel> | null = null;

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

export const showsText = async (image: Buffer): Promise<boolean> => {
	/** Measured on 1,323 stills. Bleach's title card of episode 18, the hardest, gets 0.79. */
	const sceneShare = 0.8;

	const classify = await Classifier.shared.load();

	return (await classify(image)) < sceneShare;
};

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
