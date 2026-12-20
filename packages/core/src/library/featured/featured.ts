import { defined, sequence } from "@sora/shared";
import { and, asc, eq, gte, inArray, lt, lte, max, or, sql } from "drizzle-orm";

import { db } from "../../database/client";
import { animeSearch, animeTrend } from "../../database/schema/catalog";
import { featuredPick, seriesRating, seriesState } from "../../database/schema/library";
import {
	series,
	titleEpisode,
	titleRelation,
	titleArtwork,
	titleBackdropUpscale,
	titleImage,
} from "../../database/schema/series";
import type { FeaturedCard, SeriesCard } from "../../models/series";
import { scheduleSeriesStore } from "../../scheduler/queue";
import { effectiveBackdrop, effectiveLogo } from "../../series/edges";
import { upscaledBackdropUrl } from "../../series/upscaled-backdrop";
import { Taste } from "../recommendations/taste";
import { Cards } from "./cards";
import {
	activityKeptFor,
	activityOf,
	affinityOf,
	arrange,
	currentFor,
	currentThresholds,
	dateBefore,
	remembered,
	isCurrent,
	longRunningAfter,
	order,
	numberOf,
	slideCount,
	startOf,
	spareCandidates,
} from "./rotation";
import type { Activity, Candidate } from "./rotation";

/** Formats worth featuring: shows and films, not music videos, specials, or OVAs. */
const formats = ["TV", "MOVIE"] as const;

/** The smallest backdrop worth leading the home page: 4K, so it stays sharp full-bleed. */
export const minBackdropSize = {
	height: 2160,
	width: 3840,
} as const;

/**
 * The well-liked, popular TV seasons and films of the search index, airing or
 * from the last year; see {@link isCurrent}, which this narrows down to.
 */
export const worthFeaturing = (now: Date) =>
	and(
		eq(animeSearch.isAdult, false),
		inArray(animeSearch.format, [...formats]),
		inArray(animeSearch.status, ["RELEASING", "FINISHED"]),
		gte(animeSearch.averageScore, currentThresholds.score),
		or(
			and(
				eq(animeSearch.status, "RELEASING"),
				gte(animeSearch.popularity, currentThresholds.airingPopularity),
			),
			and(
				gte(animeSearch.popularity, currentThresholds.popularity),
				gte(animeSearch.startDate, dateBefore(now, currentFor)),
			),
		),
	);

/** What one profile is featured in one rotation. */
class Picker {
	/**
	 * Whether the shown backdrop is 4K, has no text and isn't a collage. A title that fails is
	 * left out until someone chooses a better one.
	 */
	static readonly #cleanBackdrop = sql<boolean>`exists (
		select 1 from ${titleImage}
		left join ${titleBackdropUpscale}
			on ${titleBackdropUpscale.key} = ${titleImage.key}
			and ${titleBackdropUpscale.sourceUrl} = ${titleImage.url}
			and ${titleBackdropUpscale.status} = 'done'
		where not coalesce(
				(select ${titleArtwork.hiddenFromFeatured} from ${titleArtwork} where ${titleArtwork.key} = ${series.key}),
				false
			)
			and ${titleImage.key} = ${series.key}
			and ${titleImage.type} = 'backdrop'
			and (
				${titleImage.url} = ${effectiveBackdrop}
				or ${upscaledBackdropUrl("")}::text || ${titleBackdropUpscale.id}::text = ${effectiveBackdrop}
			)
			and ${titleImage.language} is null
			and ${titleImage.isCollage} = false
			and coalesce(
				case when ${upscaledBackdropUrl("")}::text || ${titleBackdropUpscale.id}::text = ${effectiveBackdrop} then ${titleBackdropUpscale.width} end,
				${titleImage.width}
			) >= ${minBackdropSize.width}
			and coalesce(
				case when ${upscaledBackdropUrl("")}::text || ${titleBackdropUpscale.id}::text = ${effectiveBackdrop} then ${titleBackdropUpscale.height} end,
				${titleImage.height}
			) >= ${minBackdropSize.height}
	)`;

	/** The most stars a rating can have and still say the profile disliked the show. */
	static readonly #dislikedRating = 2;

	readonly #userId: string;
	readonly #rotation: number;
	readonly #now: Date;

	constructor(userId: string, rotation: number, now: Date) {
		this.#userId = userId;
		this.#rotation = rotation;
		this.#now = now;
	}

	/**
	 * Series the profile is never featured: those it completed, which have
	 * nothing new for it, and every season of a show it dropped or rated
	 * {@link Picker.#dislikedRating} stars or fewer.
	 */
	async unwanted(): Promise<Set<string>> {
		const userId = this.#userId;

		const rejectedShows = db
			.select({
				key: series.key,
			})
			.from(seriesState)
			.innerJoin(series, eq(series.id, seriesState.seriesId))
			.where(and(eq(seriesState.userId, userId), eq(seriesState.status, "dropped")))
			.union(
				db
					.select({
						key: series.key,
					})
					.from(seriesRating)
					.innerJoin(series, eq(series.id, seriesRating.seriesId))
					.where(
						and(eq(seriesRating.userId, userId), lte(seriesRating.rating, Picker.#dislikedRating)),
					),
			);

		const [rejected, completed] = await Promise.all([
			db
				.select({
					id: series.id,
				})
				.from(series)
				.where(inArray(series.key, rejectedShows)),
			db
				.select({
					id: seriesState.seriesId,
				})
				.from(seriesState)
				.where(and(eq(seriesState.userId, userId), eq(seriesState.status, "completed"))),
		]);

		return new Set([...rejected, ...completed].map((row) => row.id));
	}

	/**
	 * Where each featured card opens: the first season of its show, by release,
	 * that the profile has not completed, so a title it never watched starts at
	 * its beginning. A show it completed in full opens at the card itself.
	 */
	async starts(cards: readonly SeriesCard[]): Promise<FeaturedCard[]> {
		const userId = this.#userId;

		if (cards.length === 0) {
			return [];
		}

		const keys = await db
			.select({
				key: series.key,
			})
			.from(series)
			.where(
				inArray(
					series.id,
					cards.map((card) => card.id),
				),
			);

		const seasons = await db
			.select({
				completed: sql<boolean>`${seriesState.status} = 'completed'`,
				id: series.id,
				key: series.key,
			})
			.from(series)
			.innerJoin(animeSearch, eq(animeSearch.anilistId, series.anilistId))
			.leftJoin(
				seriesState,
				and(eq(seriesState.seriesId, series.id), eq(seriesState.userId, userId)),
			)
			.where(
				and(
					inArray(
						series.key,
						keys.map((row) => row.key),
					),
					inArray(animeSearch.format, [...formats]),
				),
			)
			.orderBy(asc(animeSearch.startDate));

		const starts = new Map<string, string>();
		const keyOf = new Map(seasons.map((season) => [season.id, season.key]));

		for (const season of seasons) {
			if (!season.completed && !starts.has(season.key)) {
				starts.set(season.key, season.id);
			}
		}

		return cards.map((card) => ({
			...card,
			start_id: starts.get(keyOf.get(card.id) ?? "") ?? card.id,
		}));
	}

	/**
	 * Picks titles to feature for the rotation from the search index, leaving out
	 * `excluded`, with their cards. `lastPicked` holds the rotation each title
	 * was last featured in, `shown` how many are featured this rotation
	 * already, and `taste` the profile's genre weights (see `Taste.weights`);
	 * see {@link order} and {@link arrange}.
	 */
	async pick({
		excluded,
		lastPicked,
		shown,
		taste,
	}: {
		excluded: ReadonlySet<string>;
		lastPicked: ReadonlyMap<string, number>;
		shown: number;
		taste: ReadonlyMap<string, number>;
	}) {
		const userId = this.#userId;
		const rotation = this.#rotation;
		const now = this.#now;

		/** Titles not stored yet that one pick queues for the scheduler, the most popular first. */
		const backfillPerPick = 20;

		const [entries, longRunning, spinOffs] = await Promise.all([
			db
				.select({
					anilistId: animeSearch.anilistId,
					genres: animeSearch.genres,
					isDrawable: sql<boolean>`coalesce(
						${effectiveLogo} is not null and ${Picker.#cleanBackdrop},
						false
					)`,
					key: series.key,
					popularity: animeSearch.popularity,
					score: sql<number>`${animeSearch.averageScore}`,
					seriesId: series.id,
					startDate: animeSearch.startDate,
					status: animeSearch.status,
				})
				.from(animeSearch)
				.leftJoin(series, eq(series.anilistId, animeSearch.anilistId))
				.where(worthFeaturing(now)),
			db
				.selectDistinct({
					key: series.key,
				})
				.from(series)
				.innerJoin(animeSearch, eq(animeSearch.anilistId, series.anilistId))
				.where(
					and(
						eq(animeSearch.status, "RELEASING"),
						lt(animeSearch.startDate, dateBefore(now, longRunningAfter)),
					),
				),
			db
				.selectDistinct({
					key: series.key,
				})
				.from(series)
				.innerJoin(titleRelation, eq(titleRelation.seriesId, series.id))
				.where(eq(titleRelation.relation, "PARENT")),
		]);

		const current = entries.filter((entry) => isCurrent(entry, now));

		const unstored = current
			.filter((entry) => entry.seriesId === null)
			.toSorted((a, b) => b.popularity - a.popularity)
			.slice(0, backfillPerPick);

		await sequence.all(unstored, ({ anilistId }) => scheduleSeriesStore(anilistId, "backfill"));

		// The seasons of a show are matched to one TMDB title, which names the show.
		const skipped = new Set([...longRunning, ...spinOffs].map((row) => row.key));
		const newest = new Map<string, (typeof current)[number]>();

		for (const entry of current) {
			if (entry.seriesId === null || entry.key === null) {
				continue;
			}

			if (!entry.isDrawable || skipped.has(entry.key)) {
				continue;
			}

			const known = newest.get(entry.key);

			if (!known || (entry.startDate ?? "") > (known.startDate ?? "")) {
				newest.set(entry.key, entry);
			}
		}

		const chosen = [...newest.values()].filter((entry) => !excluded.has(defined(entry.seriesId)));

		const [airings, activity] = await Promise.all([
			this.#airings(chosen.map((entry) => defined(entry.seriesId))),
			this.#activities(chosen.map((entry) => entry.anilistId)),
		]);

		const candidates = chosen.map((entry): Candidate => {
			const id = defined(entry.seriesId);
			const picked = lastPicked.get(id);
			let lastPickedAt: Date | null = null;

			if (picked !== undefined) {
				lastPickedAt = startOf(picked);
			}

			return {
				activity: activity.get(entry.anilistId) ?? {
					past: null,
					recent: null,
				},
				affinity: affinityOf(entry.genres, taste),
				id,
				lastAiredAt: airings.get(id) ?? null,
				lastPickedAt,
				startDate: entry.startDate,
				status: entry.status,
			};
		});

		const ordered = order(candidates, userId, rotation, now);

		const tried = [...ordered.news, ...ordered.repeats, ...ordered.rest].slice(
			0,
			slideCount + spareCandidates,
		);

		const cards = await Cards.load(tried);

		return {
			cards,
			picked: arrange(ordered, (id) => tried.includes(id) && cards.showable(id), shown),
		};
	}

	/** When the newest episode of each series aired, up to `now`, by series ID. */
	async #airings(seriesIds: readonly string[]) {
		const now = this.#now;

		if (seriesIds.length === 0) {
			return new Map<string, Date>();
		}

		const rows = await db
			.select({
				lastAiredAt: max(titleEpisode.airedAt),
				seriesId: titleEpisode.seriesId,
			})
			.from(titleEpisode)
			.where(and(inArray(titleEpisode.seriesId, [...seriesIds]), lte(titleEpisode.airedAt, now)))
			.groupBy(titleEpisode.seriesId);

		return new Map(
			rows.flatMap((row) => {
				if (row.lastAiredAt) {
					return [[row.seriesId, row.lastAiredAt] as const];
				}

				return [];
			}),
		);
	}

	/** The AniList activity of each entry over the last month, by AniList ID. */
	async #activities(anilistIds: readonly number[]) {
		const now = this.#now;

		if (anilistIds.length === 0) {
			return new Map<number, Activity>();
		}

		const rows = await db
			.select()
			.from(animeTrend)
			.where(
				and(
					inArray(animeTrend.anilistId, [...anilistIds]),
					gte(animeTrend.day, dateBefore(now, activityKeptFor)),
				),
			);

		const byEntry = Map.groupBy(rows, (row) => row.anilistId);

		return new Map(anilistIds.map((id) => [id, activityOf(byEntry.get(id) ?? [], now)] as const));
	}
}

export const featured = {
	/**
	 * Up to {@link slideCount} titles, picked once a day at 06:00 UTC in each profile's own
	 * order.
	 * Titles with a reason to be there now (see {@link reasonsOf}) come first, weighted by taste
	 * (see {@link affinityOf}).
	 * Completed seasons, and shows the profile dropped or rated two stars or fewer, are never
	 * featured.
	 */
	async list(userId: string, now = new Date()): Promise<FeaturedCard[]> {
		const rotation = numberOf(now);
		const picker = new Picker(userId, rotation, now);

		const picks = await db
			.select()
			.from(featuredPick)
			.where(
				and(eq(featuredPick.userId, userId), gte(featuredPick.rotation, rotation - remembered)),
			)
			.orderBy(asc(featuredPick.position));

		const unwanted = await picker.unwanted();

		const current = picks.filter((pick) => pick.rotation === rotation);
		const kept = current.map((pick) => pick.seriesId);
		const keptCards = await Cards.load(kept);
		const shown = kept.filter((id) => !unwanted.has(id) && keptCards.showable(id));

		if (shown.length >= slideCount) {
			return picker.starts(shown.slice(0, slideCount).flatMap((id) => keptCards.get(id) ?? []));
		}

		const lastPicked = new Map<string, number>();

		for (const pick of picks) {
			if (pick.rotation !== rotation) {
				lastPicked.set(pick.seriesId, Math.max(pick.rotation, lastPicked.get(pick.seriesId) ?? 0));
			}
		}

		const taste = await Taste.of(userId);

		const { picked: added, cards } = await picker.pick({
			excluded: new Set([...kept, ...unwanted]),
			lastPicked,
			shown: shown.length,
			taste: taste.weights,
		});

		if (added.length > 0) {
			const after = Math.max(-1, ...current.map((pick) => pick.position));
			await db
				.insert(featuredPick)
				.values(
					added.map((seriesId, index) => ({
						position: after + 1 + index,
						rotation,
						seriesId,
						userId,
					})),
				)
				.onConflictDoNothing();
		}

		if (current.length === 0) {
			await db
				.delete(featuredPick)
				.where(
					and(eq(featuredPick.userId, userId), lt(featuredPick.rotation, rotation - remembered)),
				);
		}

		return picker.starts([
			...shown.flatMap((id) => keptCards.get(id) ?? []),
			...added.flatMap((id) => cards.get(id) ?? []),
		]);
	},
};
