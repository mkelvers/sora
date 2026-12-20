import { hour, chunked, sequence } from "@sora/shared";

import { anilist } from "../../anilist/client";
import { EpisodeAiringsDocument } from "../../anilist/graphql.generated";
import { zEpisodeAiringsQuery } from "../../anilist/validation.generated";
import { anilistKey } from "../../series/episodes";

/** One AniList episode broadcast. */
export interface AiringBroadcast {
	anilistId: number;
	episode: number;
	/** ISO 8601 timestamp. */
	airingAt: string;
}

/**
 * When each episode airs, keyed by {@link anilistKey}. A TMDB air date can be a day late, so
 * this is the moment to trust. Most older anime have no schedule.
 * @throws {UpstreamUnavailableError} when AniList cannot be reached.
 */
export const fetchEpisodeAirings = async (
	anilistIds: readonly number[],
): Promise<Map<string, Date>> => {
	/** Entries {@link fetchEpisodeAirings} asks AniList about per request. */
	const airingsBatchSize = 50;

	const ids = [...new Set(anilistIds)];
	const airings = new Map<string, Date>();

	const readPage = async (batch: number[], page: number): Promise<void> => {
		const { Page } = await anilist(
			EpisodeAiringsDocument,
			{
				ids: batch,
				page,
			},
			zEpisodeAiringsQuery,
			{
				maxAgeMs: hour,
			},
		);

		for (const entry of Page?.airingSchedules ?? []) {
			if (entry) {
				airings.set(anilistKey(entry.mediaId, entry.episode), new Date(entry.airingAt * 1000));
			}
		}

		if (Page?.pageInfo?.hasNextPage) {
			await readPage(batch, page + 1);
		}
	};

	await sequence.all(chunked(ids, airingsBatchSize), (batch) => readPage(batch, 1));

	return airings;
};
