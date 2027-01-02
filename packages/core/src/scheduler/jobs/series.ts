import { attempt, day, hour, minute, sequence } from "@sora/shared";
import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import type { JobHelpers, Task } from "graphile-worker";
import { z } from "zod";

import { anilist } from "../../anilist/client";
import { NewEntriesDocument } from "../../anilist/graphql.generated";
import { zNewEntriesQuery } from "../../anilist/validation.generated";
import { fuzzyDate } from "../../catalog/models/text";
import { catalog } from "../../catalog/queries/anime";
import { config } from "../../config";
import { db } from "../../database/client";
import { animeSearch, tmdbResponse } from "../../database/schema/catalog";
import {
	episodeProgress,
	listTitle,
	seriesRating,
	seriesState,
} from "../../database/schema/library";
import { providerEpisodes } from "../../database/schema/playback";
import { series, titleEpisode, tmdbMapping } from "../../database/schema/series";
import { UnknownAnimeError, UpstreamUnavailableError } from "../../errors";
import { watchlist } from "../../library/watchlist/watchlist";
import { aniKoto } from "../../playback/providers/registry";
import { franchiseRelations, idsRelatedBy } from "../../series/entries";
import { releaseTime } from "../../series/episodes";
import { mappings } from "../../series/mapping";
import { store } from "../../series/store";
import { editsWindowMs, getShow, withEdits } from "../../tmdb/resources";
import { parseInput } from "../payload";
import { scheduleSeriesStore, scheduleRefresh } from "../queue";
import { Absence } from "./absence";
import { Behind, storedShowMs } from "./behind";
import { Season } from "./parts";
import { StoredEpisodes } from "./stored-episodes";

export const storeEntry = async (
	rawPayload: Parameters<Task>[0],
	helpers: Pick<JobHelpers, "logger"> & {
		job: Pick<JobHelpers["job"], "updated_at">;
	},
) => {
	const { anilistId } = parseInput(
		z.object({
			anilistId: z.number().int().positive(),
		}),
		rawPayload,
	);

	const load = () =>
		db
			.select({
				createdAt: series.createdAt,
				laidOutAt: series.laidOutAt,
				seriesId: series.id,
				status: series.status,
			})
			.from(series)
			.where(eq(series.anilistId, anilistId))
			.limit(1);

	const [before] = await load();
	const queuedAt = helpers.job.updated_at;

	// Searches queue a title again while its first layout runs, only to have it stored.
	const isLaidOut = before && (before.laidOutAt >= queuedAt || before.createdAt >= queuedAt);

	if (isLaidOut) {
		helpers.logger.info(`Series ${before.seriesId} of anime ${anilistId} is already laid out`);

		return;
	}

	const { data, error } = await attempt(
		(async () => {
			if (before) {
				await new Season(anilistId).divide(before.seriesId);
			}

			return await store.save(anilistId);
		})(),
		UnknownAnimeError,
	);

	if (error) {
		// Searches queue every entry they find that is not stored, so an entry
		// left in the index would be queued again by each one. A sync puts it
		// back should AniList serve it again.
		await db.delete(animeSearch).where(eq(animeSearch.anilistId, anilistId));

		// A series stored before AniList deleted its entry, or marked it adult,
		// can never be laid out again, and the upkeep jobs would queue it again
		// every hour. It goes, unless a viewer has watched, listed or rated it:
		// deleting it would delete that too.
		const removed = await db
			.delete(series)
			.where(
				and(
					eq(series.anilistId, anilistId),
					notExists(
						db.select().from(episodeProgress).where(eq(episodeProgress.seriesId, series.id)),
					),
					notExists(db.select().from(seriesState).where(eq(seriesState.seriesId, series.id))),
					notExists(db.select().from(seriesRating).where(eq(seriesRating.seriesId, series.id))),
					notExists(db.select().from(listTitle).where(eq(listTitle.seriesId, series.id))),
				),
			)
			.returning({
				id: series.id,
			});

		if (removed.length > 0) {
			helpers.logger.warn(
				`Anime ${anilistId} is gone from AniList; removed its series ${removed.map((row) => row.id).join(", ")}`,
			);

			return;
		}

		helpers.logger.warn(`Anime ${anilistId} is gone from AniList; not storing its series`);

		return;
	}

	if (data === null) {
		helpers.logger.info(`Anime ${anilistId} has a newer layout; not storing this one`);

		return;
	}

	helpers.logger.info(`Stored series ${data} for anime ${anilistId}`);

	const [after] = await load();
	const hasJustEnded = before && before.status !== "FINISHED" && after?.status === "FINISHED";

	if (hasJustEnded) {
		const { episodes } = await catalog.anime(anilistId);

		await watchlist.followEnding(data, episodes);
	}
};

/** The graphile-worker task that finds new entries to store. */
export const discoverEntriesTask = "discover-series-entries";

export const discoverEntries: Task = async (_payload, helpers) => {
	/** Upcoming entries premiering within this window are stored ahead of time. */
	const premiereWindowMs = 14 * day;

	/**
	 * Pages of upcoming and airing entries read per run, newest first. AniList
	 * lists well under 1,000 of them at a time.
	 */
	const discoveryPageLimit = 20;

	/** AniList pages are capped at 50 entries. */
	const entriesPerPage = 50;

	const premiereCutoff = new Date(Date.now() + premiereWindowMs).toISOString().slice(0, 10);

	const discoverPage = async (page: number, queuedSoFar: number): Promise<number> => {
		const { Page } = await anilist(
			NewEntriesDocument,
			{
				page,
				perPage: entriesPerPage,
			},
			zNewEntriesQuery,
			{
				maxAgeMs: hour,
			},
		);

		const entries = (Page?.media ?? []).flatMap((media) => {
			if (media && media.format !== "MUSIC") {
				return [media];
			}

			return [];
		});

		const stored = await store.ids([
			...entries.map((entry) => entry.id),
			...entries.flatMap((entry) => idsRelatedBy(entry, franchiseRelations)),
		]);

		const wanted = entries.filter((entry) => {
			let startDate: string | null = null;

			if (entry.startDate) {
				startDate = fuzzyDate(entry.startDate);
			}

			const premieresSoon =
				startDate !== null && startDate.length === 10 && startDate <= premiereCutoff;

			const isWanted =
				(config.preloadTitles && (entry.status === "RELEASING" || premieresSoon)) ||
				idsRelatedBy(entry, franchiseRelations).some((id) => stored.has(id));

			return !stored.has(entry.id) && isWanted;
		});

		await sequence.all(wanted, (entry) => scheduleSeriesStore(entry.id, "backfill"));

		const queuedNow = queuedSoFar + wanted.length;

		if (Page?.pageInfo?.hasNextPage !== true || page >= discoveryPageLimit) {
			return queuedNow;
		}

		return await discoverPage(page + 1, queuedNow);
	};

	const queued = await discoverPage(1, 0);

	if (queued > 0) {
		helpers.logger.info(`Queued ${queued} entries to store their series`);
	}
};

/** Whether AniKoto carries a stored episode, which a series lists it for (see `isAvailable`). */
const onAniKoto = sql`exists (
    select 1
    from ${providerEpisodes}, jsonb_array_elements(${providerEpisodes.units}) as unit
    where ${providerEpisodes.anilistId} = ${series.anilistId}
      and ${providerEpisodes.provider} = ${aniKoto.id}
      and (unit ->> 'number')::numeric = ${titleEpisode.number}
  )`;

const airedLately = sql`${releaseTime} between now() - make_interval(secs => ${editsWindowMs / 1000}) and now()`;

/** Whether a stored episode has no title, or only TMDB's "Episode N". */
const isUnnamed = sql`(${titleEpisode.title} is null or ${titleEpisode.title} ~* '^episode [0-9]+$')`;

/** The graphile-worker task that fills in details TMDB added after an episode aired. */
export const refreshDetailsTask = "refresh-episode-details";

export const refreshEpisodeDetails = async (
	_payload: Parameters<Task>[0],
	{ logger }: Pick<Parameters<Task>[1], "logger">,
) => {
	/**
	 * How far apart the runs of {@link refreshEpisodeDetails} are, as the
	 * scheduler's crontab has it. TMDB's CDN answers a change log's request with
	 * the same copy for ten minutes, so runs any closer would be answered with
	 * what the run before got.
	 */
	const runEveryMs = 12 * minute;

	// TMDB serves the show without new details for hours, so its change logs are read instead.
	const awaited = await db.execute<{
		series_id: string;
		show_id: number;
		season_number: number;
		episode_number: number;
		missing_for_ms: number;
		release_date: string;
	}>(sql`
    select
      ${series.id} as series_id,
      substring(${series.key} from '[0-9]+$')::int as show_id,
      ${titleEpisode.tmdbSeasonNumber} as season_number,
      ${titleEpisode.tmdbEpisodeNumber} as episode_number,
      to_char(${releaseTime} at time zone 'UTC', 'YYYY-MM-DD') as release_date,
      (extract(epoch from now() - ${releaseTime}) * 1000)::float8 as missing_for_ms
    from ${titleEpisode}
    inner join ${series} on ${series.id} = ${titleEpisode.seriesId}
    left join lateral (
      select
        earlier.number,
        earlier.title is not null and earlier.title !~* '^episode [0-9]+$' as is_named,
        earlier.overview,
        earlier.still_url
      from series_episode as earlier
      where earlier.series_id = ${series.id}
        and earlier.tmdb_episode_number is not null
        and earlier.number < ${titleEpisode.number}
      order by earlier.number desc
      limit 1
    ) as previous on true
    where ${series.key} ~ '^(tv|shorts):[0-9]+$'
      and ${titleEpisode.tmdbEpisodeNumber} is not null
      and ${airedLately}
      and (
        (${isUnnamed} and coalesce(previous.is_named, true))
        or (${titleEpisode.overview} is null and (previous.number is null or previous.overview is not null))
        or (${titleEpisode.stillUrl} is null and (previous.number is null or previous.still_url is not null))
      )
      and ${onAniKoto}
  `);

	const copied = await sequence.all(
		[...Map.groupBy(awaited, (episode) => episode.series_id)],
		async ([seriesId, episodes]) => {
			const showId = episodes[0]?.show_id;

			if (showId === undefined) {
				return 0;
			}

			const show = await attempt(
				getShow(showId, {
					maxAgeMs: storedShowMs,
				}),
				UpstreamUnavailableError,
			);

			if (show.error) {
				logger.warn(`TMDB failed for show ${showId}: ${show.error.message}`);

				return 0;
			}

			const edited = await attempt(
				Promise.all(
					episodes.flatMap((episode) => {
						const listed = show.data?.episodes.find(
							(candidate) =>
								candidate.season_number === episode.season_number &&
								candidate.episode_number === episode.episode_number,
						);

						if (!listed) {
							return [];
						}

						const recheckMs = new Absence(episode.missing_for_ms).recheckAfter({
							max: editsWindowMs,
							min: runEveryMs,
						});

						return [
							withEdits(listed, {
								// A minute short, so a run is never a moment too early for it.
								maxAgeMs: recheckMs - minute,
								releaseDate: episode.release_date,
							}),
						];
					}),
				),
				UpstreamUnavailableError,
			);

			if (edited.error) {
				logger.warn(`TMDB failed for show ${showId}: ${edited.error.message}`);

				return 0;
			}

			return await new StoredEpisodes(seriesId).copy(showId, edited.data);
		},
	);

	let updated = 0;

	for (const count of copied) {
		updated += count;
	}

	if (updated > 0) {
		logger.info(`Filled in ${updated} of ${awaited.length} episodes awaiting details from TMDB`);
	}
};

/** The graphile-worker task that picks up episodes TMDB starts to list. */
export const refreshListingsTask = "refresh-episode-listings";

export const refreshEpisodeListings = async (
	_payload: Parameters<Task>[0],
	{ logger }: Pick<Parameters<Task>[1], "logger">,
) => {
	// Finished standalone titles have no airing job to revisit a failed
	// match. Retry them monthly, and apply successful mappings resolved
	// after the last layout, including those resolved through a sequel.
	const staleMappings = await db.execute<{
		anilist_id: number;
		retry_match: boolean;
	}>(sql`
    select ${series.anilistId} as anilist_id,
      (${tmdbMapping.tmdbId} is null) as retry_match
    from ${series}
    inner join ${tmdbMapping} on ${tmdbMapping.anilistId} = ${series.anilistId}
    where (
      (${tmdbMapping.tmdbId} is not null and ${tmdbMapping.resolvedAt} > ${series.laidOutAt})
      or (
        ${series.kind} = 'standalone'
        and ${tmdbMapping.tmdbId} is null
        and ${series.status} = 'FINISHED'
        and ${tmdbMapping.resolvedAt} < now() - interval '30 days'
        and ${series.laidOutAt} < now() - interval '30 days'
      )
    )
    order by ${series.laidOutAt}
    limit 50
  `);

	await sequence.all([...staleMappings], async (row) => {
		if (row.retry_match) {
			await mappings.expire(row.anilist_id);
		}

		await scheduleRefresh(row.anilist_id);
	});

	const unlisted = sql`(
    ${series.kind} = 'tv'
    and ${titleEpisode.tmdbEpisodeNumber} is null
  )`;

	const lacksDetails = sql`(
    ${airedLately}
    and (${isUnnamed} or ${titleEpisode.overview} is null or ${titleEpisode.stillUrl} is null)
  )`;

	const rows = await db.execute(sql`
    select
      ${series.id} as series_id,
      ${series.key} as key,
      ${series.anilistId} as anilist_id,
      bool_or(${unlisted}) as is_unlisted,
      (extract(epoch from now() - max(${releaseTime}) filter (where ${unlisted})) * 1000)::float8 as unlisted_for_ms,
      coalesce(bool_or(${lacksDetails}), false) as lacks_details,
      (extract(epoch from now() - max(${releaseTime}) filter (where ${lacksDetails})) * 1000)::float8 as lacking_for_ms,
      (extract(epoch from now() - ${series.laidOutAt}) * 1000)::float8 as laid_out_for_ms
    from ${titleEpisode}
    inner join ${series} on ${series.id} = ${titleEpisode.seriesId}
    where (${unlisted} or ${lacksDetails})
      and ${onAniKoto}
    group by ${series.id}
  `);

	const behind = z.array(Behind.schema).parse([...rows]);

	const showIds = new Map(
		behind.flatMap(({ series_id, key }) => {
			const showId = /^(?:tv|shorts):(?<id>\d+)$/u.exec(key)?.[1];

			if (showId) {
				return [[series_id, Number(showId)] as const];
			}

			return [];
		}),
	);

	// When each show was last fetched, so one fetched lately is not even read.
	const paths = [...new Set(showIds.values())].map((showId) => `/tv/${showId}`);

	let fetchedRows: {
		at: Date;
		path: string;
	}[] = [];

	if (paths.length > 0) {
		fetchedRows = await db
			.select({
				at: sql<Date>`max(${tmdbResponse.fetchedAt})`.mapWith(tmdbResponse.fetchedAt),
				path: tmdbResponse.path,
			})
			.from(tmdbResponse)
			.where(inArray(tmdbResponse.path, paths))
			.groupBy(tmdbResponse.path);
	}

	const fetchedAt = new Map(fetchedRows.map(({ path, at }) => [path, at.getTime()] as const));

	const outcomes = await sequence.all(behind, async (row) => {
		const showId = showIds.get(row.series_id);

		if (showId === undefined) {
			return await new Behind(row).relayout();
		}

		return await new Behind(row).refresh(showId, fetchedAt, logger);
	});

	let fetched = 0;
	let updated = 0;
	let queued = 0;

	for (const outcome of outcomes) {
		fetched += outcome.fetched;
		updated += outcome.updated;
		queued += outcome.queued;
	}

	logger.info(
		`Asked TMDB for ${fetched} of ${showIds.size} shows it is behind on, filled in ${updated} episodes, and queued ${queued} of ${behind.length} series to be laid out again`,
	);
};
