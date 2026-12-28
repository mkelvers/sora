import { attempt, sequence } from "@sora/shared";
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import type { Task } from "graphile-worker";

import type { Anime } from "../../catalog/models/anime";
import { fetchLatestAiring } from "../../catalog/queries/anime";
import { db } from "../../database/client";
import {
	animeScheduleRelease,
	animeScheduleShow,
	providerMapping,
} from "../../database/schema/playback";
import { getStoredUnits, refreshProviderUnits } from "../../playback/episodes/episodes";
import { aniKoto, providers } from "../../playback/providers/registry";
import { extendThroughReleased } from "./airing-plan";
import type { AiringState } from "./airing-plan";

export class Tracked {
	readonly #anime: Anime;

	constructor(anime: Anime) {
		this.#anime = anime;
	}

	async aniKoto() {
		const anilistId = this.#anime.id;

		const [[mapping], stored] = await Promise.all([
			db
				.select({
					anikotoId: providerMapping.providerMediaId,
				})
				.from(providerMapping)
				.where(
					and(eq(providerMapping.anilistId, anilistId), eq(providerMapping.provider, aniKoto.id)),
				)
				.limit(1),
			getStoredUnits([anilistId]),
		]);

		const units = stored.find((entry) => entry.provider === aniKoto.id)?.units ?? [];

		// MegaPlay's list is made up from AniList's episode count, so only AniKoto's says what
		// is out.
		return {
			/** Whether AniKoto has the anime in its catalogue, with episodes or not yet. */
			carried: Boolean(mapping?.anikotoId),
			/** The latest episode AniKoto carries, or `null` when it carries none. */
			latest: units.at(-1)?.number ?? null,
			/** Every episode AniKoto carries, by number. */
			numbers: units.map((unit) => unit.number),
		};
	}

	async refresh(logger: Parameters<Task>[1]["logger"]) {
		const anime = this.#anime;

		// Playback falls back through every provider, so all of them are refreshed.
		await sequence.all(providers, async (provider) => {
			const { error } = await attempt(
				refreshProviderUnits(anime, provider, {
					retryUnmatched: true,
				}),
			);

			if (error) {
				logger.warn(`Provider ${provider.id} failed for anime ${anime.id}: ${error.message}`);
			}
		});
	}

	get layout(): Omit<Anime, "score" | "popularity" | "tags" | "recommendations"> {
		const {
			score: _score,
			popularity: _popularity,
			tags: _tags,
			recommendations: _recommendations,
			...inputs
		} = this.#anime;

		return inputs;
	}

	async latestAired(): Promise<AiringState["latestAiredEpisode"]> {
		const anime = this.#anime;

		let fromNext: number | null = null;
		let fromStatus: number | null = null;

		if (anime.nextEpisode && anime.nextEpisode.number > 1) {
			fromNext = anime.nextEpisode.number - 1;
		}

		if (anime.status === "FINISHED") {
			fromStatus = anime.episodes;
		}

		const latestAiring = await fetchLatestAiring(anime.id);
		const scheduled = latestAiring?.episode ?? null;
		const known = [fromNext, fromStatus, scheduled].filter((episode) => episode !== null);

		if (known.length === 0) {
			return null;
		}

		const latest = Math.max(...known);

		// AniList records only the last episode of a double premiere.
		const released = await db
			.selectDistinct({
				episode: animeScheduleRelease.episode,
			})
			.from(animeScheduleRelease)
			.innerJoin(animeScheduleShow, eq(animeScheduleShow.route, animeScheduleRelease.route))
			.where(
				and(
					eq(animeScheduleShow.anilistId, anime.id),
					inArray(animeScheduleRelease.airType, ["raw", "sub"]),
					gt(animeScheduleRelease.episode, latest),
					lte(animeScheduleRelease.airsAt, new Date()),
				),
			);

		return extendThroughReleased(
			latest,
			released.map((release) => release.episode),
		);
	}
}
