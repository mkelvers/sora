import { attempt, defined, sequence } from "@sora/shared";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "../database/client";
import { episodeStill, series, titleEpisode } from "../database/schema/series";
import { UpstreamUnavailableError } from "../errors";
import { getEpisodeStills, imageUrl } from "../tmdb/resources";
import { hasBlackBars, bestFirst, showsText } from "../tmdb/stills";

/** A still TMDB lists for an episode. */
class Still {
	readonly #path: string;

	constructor(path: string) {
		this.#path = path;
	}

	/** The still's image, 780 pixels wide. */
	async load(): Promise<Buffer> {
		const url = defined(imageUrl(this.#path, "w780"));

		const response = await fetch(url, {
			signal: AbortSignal.timeout(10_000),
		});

		if (!response.ok) {
			throw new Error(`${url} answered ${response.status}`);
		}

		return Buffer.from(await response.arrayBuffer());
	}
}

export const stills = {
	/**
	 * Prefers stills with no language, black bars or text. When none is fit, the best ranked
	 * still beats the series' backdrop.
	 * Returns `null` when TMDB has none.
	 * @throws {UpstreamUnavailableError} when stills are listed but none could be loaded.
	 */
	async choose(
		showId: number,
		seasonNumber: number,
		episodeNumber: number,
		defaultPath: string | null,
	): Promise<string | null> {
		/** How many stills of an episode are looked at, best ranked first, before the best ranked is taken. */
		const limit = 8;

		const ranked = bestFirst(
			await getEpisodeStills(showId, seasonNumber, episodeNumber),
			defaultPath,
		);

		const pool = ranked.filter((still) => still.iso_639_1 === null).slice(0, limit);

		let measured = 0;

		const accepted = await sequence.first(pool, async (still) => {
			const { data, error } = await attempt(new Still(still.file_path).load());

			if (error) {
				return null;
			}

			measured += 1;

			if (await hasBlackBars(data)) {
				return;
			}

			if (await showsText(data)) {
				return;
			}

			return still.file_path;
		});

		if (accepted) {
			return accepted;
		}

		if (pool.length > 0 && measured === 0) {
			throw new UpstreamUnavailableError("none of an episode's stills could be loaded", {
				retryAfterMs: null,
			});
		}

		return ranked[0]?.file_path ?? defaultPath;
	},

	/**
	 * Stores the chosen still of a TMDB episode, `null` for none, and puts it on
	 * the stored episodes of every series laid out from that show, so readers
	 * see it before the series is laid out again.
	 */
	async store(
		showId: number,
		seasonNumber: number,
		episodeNumber: number,
		path: string | null,
	): Promise<void> {
		await db
			.insert(episodeStill)
			.values({
				chosenAt: new Date(),
				episodeNumber,
				path,
				seasonNumber,
				showId,
			})
			.onConflictDoUpdate({
				set: {
					chosenAt: new Date(),
					path,
				},
				target: [episodeStill.showId, episodeStill.seasonNumber, episodeStill.episodeNumber],
			});

		await db
			.update(titleEpisode)
			.set({
				stillUrl: imageUrl(path, "original"),
			})
			.where(
				and(
					inArray(
						titleEpisode.seriesId,
						db
							.select({
								id: series.id,
							})
							.from(series)
							.where(eq(series.key, `tv:${showId}`)),
					),
					eq(titleEpisode.tmdbSeasonNumber, seasonNumber),
					eq(titleEpisode.tmdbEpisodeNumber, episodeNumber),
				),
			);
	},
};
