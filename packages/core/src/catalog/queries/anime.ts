import { attempt, day, hour } from "@sora/shared";
import { eq, inArray, sql } from "drizzle-orm";

import { anilist, loadMedia } from "../../anilist/client";
import { AnimeDetailsDocument, LatestAiringDocument } from "../../anilist/graphql.generated";
import type { AnimeDetailsFragment } from "../../anilist/graphql.generated";
import { zAnimeDetailsQuery, zLatestAiringQuery } from "../../anilist/validation.generated";
import { db } from "../../database/client";
import { anime as animeTable } from "../../database/schema/catalog";
import { UnknownAnimeError } from "../../errors";
import { startTrackingAiring } from "../../scheduler/queue";
import { toDetails, toCard } from "../models/anime";
import type { Anime, AnimeCard } from "../models/anime";
import { fromUnixSeconds } from "../models/text";
import type { AiringBroadcast } from "./schedule";

export const fetchLatestAiring = async (anilistId: number): Promise<AiringBroadcast | null> => {
	const { Page } = await anilist(
		LatestAiringDocument,
		{
			id: anilistId,
		},
		zLatestAiringQuery,
		{
			maxAgeMs: 0,
		},
	);

	const latest = Page?.airingSchedules?.[0];

	if (latest) {
		return {
			airingAt: fromUnixSeconds(latest.airingAt),
			anilistId,
			episode: latest.episode,
		};
	}

	return null;
};

class Details {
	/**
	 * Loads anime details by ID, up to 200 to a request shared by every caller
	 * that asks while it waits its turn; see {@link loadMedia}. Layouts and
	 * airing checks each ask for one anime, so running at once they share a
	 * request rather than spend one each.
	 */
	readonly #load = loadMedia({
		document: AnimeDetailsDocument,
		media: ({ page0, page1, page2, page3 }) =>
			[page0, page1, page2, page3].flatMap((page) => page?.media ?? []),
		pages: 4,
		schema: zAnimeDetailsQuery,
		variables: ([ids0 = [], ids1 = [], ids2 = [], ids3 = []]) => ({
			ids0,
			ids1,
			ids2,
			ids3,
			with1: ids1.length > 0,
			with2: ids2.length > 0,
			with3: ids3.length > 0,
		}),
	});

	async fetch(anilistId: number): Promise<AnimeDetailsFragment> {
		/** Japan Standard Time, which AniList's dates are in, is UTC+9. */
		const japanOffsetMs = 9 * hour;

		const loaded = await this.#load([anilistId]);
		const media = loaded.get(anilistId);

		if (!media || media.isAdult) {
			throw new UnknownAnimeError(anilistId);
		}

		if (media.status !== "RELEASING" || media.nextAiringEpisode) {
			return media;
		}

		if (!media.episodes) {
			return media;
		}

		// AniList's editors often mark an anime finished a day late.
		const latest = await fetchLatestAiring(media.id);

		if (!latest || latest.episode < media.episodes) {
			return media;
		}

		const aired = new Date(Date.parse(latest.airingAt) + japanOffsetMs);
		let { endDate } = media;

		if (!media.endDate?.year) {
			endDate = {
				day: aired.getUTCDate(),
				month: aired.getUTCMonth() + 1,
				year: aired.getUTCFullYear(),
			};
		}

		return {
			...media,
			endDate,
			status: "FINISHED",
		};
	}
}

const details = new Details();

export const mayGainEpisodes = (
	media: Pick<AnimeDetailsFragment, "status" | "endDate">,
	now: Date,
) => {
	/**
	 * Finales often reach providers a day or more after they air, while AniList
	 * marks the anime finished right away. An anime that finished within this
	 * window is still tracked until its last episode is released.
	 */
	const recentlyFinishedMs = 14 * day;

	switch (media.status) {
		case "RELEASING":
		case "NOT_YET_RELEASED":
		case "HIATUS": {
			return true;
		}

		case "FINISHED": {
			const end = media.endDate;

			if (!end?.year || !end.month) {
				return false;
			}

			if (!end.day) {
				return false;
			}

			return now.getTime() - Date.UTC(end.year, end.month - 1, end.day) < recentlyFinishedMs;
		}

		default: {
			return false;
		}
	}
};

export const catalog = {
	async anime(anilistId: number): Promise<Anime> {
		const [stored] = await db
			.select({
				media: animeTable.media,
			})
			.from(animeTable)
			.where(eq(animeTable.anilistId, anilistId))
			.limit(1);

		if (stored) {
			return toDetails(stored.media);
		}

		const media = await details.fetch(anilistId);
		await db
			.insert(animeTable)
			.values({
				anilistId: media.id,
				media,
				refreshedAt: new Date(),
				status: media.status,
			})
			.onConflictDoNothing();

		if (mayGainEpisodes(media, new Date())) {
			await startTrackingAiring(anilistId);
		}

		return toDetails(media);
	},

	async cards(ids: readonly number[]): Promise<Map<number, AnimeCard>> {
		if (ids.length === 0) {
			return new Map();
		}

		const rows = await db
			.select({
				media: animeTable.media,
			})
			.from(animeTable)
			.where(inArray(animeTable.anilistId, [...new Set(ids)]));

		return new Map(rows.map((row) => [row.media.id, toCard(row.media)]));
	},

	async refresh(anilistId: number): Promise<Anime> {
		const media = await details.fetch(anilistId);

		const values = {
			anilistId: media.id,
			media,
			refreshedAt: new Date(),
			status: media.status,
		};

		await db
			.insert(animeTable)
			.values(values)
			.onConflictDoUpdate({
				set: {
					media: values.media,
					refreshedAt: values.refreshedAt,
					status: values.status,
				},
				target: animeTable.anilistId,
			});

		return toDetails(media);
	},

	async refreshStale() {
		/**
		 * How many stale anime {@link catalog.refreshStale} fetches in one run: five
		 * AniList requests of {@link Details}, which hold 200 each.
		 */
		const staleBatch = 1000;

		const stale = await db
			.select({
				anilistId: animeTable.anilistId,
			})
			.from(animeTable)
			// Studios as edges, each saying whether it made the anime, are the
			// newest field the fragment asks for.
			.where(sql`not (${animeTable.media} -> 'studios' ? 'edges')`)
			.limit(staleBatch);

		const gone: number[] = [];
		await Promise.all(
			stale.map(async ({ anilistId }) => {
				const { error } = await attempt(catalog.refresh(anilistId), UnknownAnimeError);

				if (error) {
					gone.push(anilistId);
				}
			}),
		);

		// With empty fields stored, an anime AniList no longer serves isn't asked for again.
		if (gone.length > 0) {
			await db
				.update(animeTable)
				.set({
					media: sql`${animeTable.media} || '{"staff":{"edges":[]},"studios":{"edges":[]}}'::jsonb`,
				})
				.where(inArray(animeTable.anilistId, gone));
		}

		return {
			refreshed: stale.length - gone.length,
			skipped: gone.length,
		};
	},
};
