import { sequence } from "@sora/shared";
import { and, eq, exists, sql } from "drizzle-orm";
import type { Task } from "graphile-worker";

import { catalog } from "../../catalog/queries/anime";
import { db } from "../../database/client";
import { animeSearch } from "../../database/schema/catalog";
import { providerEpisodes } from "../../database/schema/playback";
import { series, titleRelation } from "../../database/schema/series";
import { progress } from "../../library/progress/progress";
import { watchlist } from "../../library/watchlist/watchlist";
import { Listing } from "../../playback/episodes/listing";
import { divideSeason } from "../../playback/episodes/parts";
import { aniKoto } from "../../playback/providers/registry";
import { mappings } from "../../series/mapping";
import { scheduleRefresh } from "../queue";

export const divideSeasonsTask = "divide-seasons";

export class Season {
	readonly #anilistId: number;

	constructor(anilistId: number) {
		this.#anilistId = anilistId;
	}

	async division() {
		const units = await new Listing(this.#anilistId, aniKoto.id).stored();

		return await divideSeason(await catalog.anime(this.#anilistId), units ?? []);
	}

	async divide(seriesId: string) {
		const anilistId = this.#anilistId;
		const { moved, own } = await this.division();

		if (moved.length === 0) {
			return;
		}

		const parts = [...new Set(moved.map(({ part }) => part.anilistId))];

		// Before the list, which a retry divides again, so a failure between the two loses nothing.
		await progress.move(seriesId, moved);
		// All were matched to TMDB as if the season ran on through the parts.
		await sequence.all([anilistId, ...parts], (id) => mappings.expire(id));
		await db
			.update(providerEpisodes)
			.set({
				units: own,
			})
			.where(
				and(eq(providerEpisodes.anilistId, anilistId), eq(providerEpisodes.provider, aniKoto.id)),
			);

		await sequence.all(parts, (part) => scheduleRefresh(part, "backfill"));

		const { episodes, status } = await catalog.anime(anilistId);

		// Someone who had gone on to the next part has watched all of this one.
		if (status === "FINISHED") {
			await watchlist.followEnding(seriesId, episodes);
		}
	}
}

export const divideSeasons = async (
	_payload: Parameters<Task>[0],
	{ logger }: Pick<Parameters<Task>[1], "logger">,
) => {
	const overlong = await db
		.select({
			anilistId: series.anilistId,
		})
		.from(series)
		.innerJoin(animeSearch, eq(animeSearch.anilistId, series.anilistId))
		.innerJoin(
			providerEpisodes,
			and(
				eq(providerEpisodes.anilistId, series.anilistId),
				eq(providerEpisodes.provider, aniKoto.id),
			),
		)
		.where(
			and(
				sql`jsonb_path_exists(${providerEpisodes.units}, '$[*] ? (@.number > $total)', jsonb_build_object('total', ${animeSearch.episodes}))`,
				exists(
					db
						.select()
						.from(titleRelation)
						.where(
							and(eq(titleRelation.seriesId, series.id), eq(titleRelation.relation, "SEQUEL")),
						),
				),
			),
		);

	const found = await sequence.all(overlong, async ({ anilistId }) => {
		const { moved } = await new Season(anilistId).division();

		if (moved.length > 0) {
			await scheduleRefresh(anilistId, "backfill");
		}

		return moved.length;
	});

	const divided = found.filter((count) => count > 0);

	if (divided.length > 0) {
		logger.info(
			`Found ${divided.length} seasons that list ${divided.reduce((sum, count) => sum + count, 0)} episodes of a part after them`,
		);
	}
};
