import { sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import { z } from "zod";

import { viewerWaitingPriority } from "../anilist/client";
import { db } from "../database/client";
import { AiringJob } from "./airing-job";
import { JobPriority } from "./job-priority";

/** The graphile-worker task that follows one anime while it airs. */
export const trackAiringTask = "track-airing";

/**
 * The priority of every airing check. graphile-worker runs lower numbers
 * first, so a due check runs ahead of any queued series layout, however long
 * that queue grows; otherwise a new episode waits behind hundreds of layouts.
 * It is also written in SQL by `reviveChecks`.
 */
export const airingCheckPriority = -1;

/**
 * Where the airing tracker left off for one anime, carried from each run of
 * {@link trackAiringTask} to the next.
 */
export interface TrackAiringPayload {
	anilistId: number;
	/** The aired episode AniKoto does not carry yet, or `null` when caught up. */
	awaitedEpisode: number | null;
	/** How many checks have already failed to find `awaitedEpisode`. */
	attempt: number;
}

/**
 * Schedules the next airing check for an anime, replacing any pending one.
 *
 * Called by the tracker at the end of each run.
 */
export const scheduleAiringCheck = async (payload: TrackAiringPayload, runAt: Date) => {
	const job = new AiringJob(payload);
	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${trackAiringTask},
      payload => ${job.json},
      run_at => ${runAt.toISOString()}::timestamptz,
      job_key => ${job.key},
      job_key_mode => 'replace',
      priority => ${airingCheckPriority}::int
    )
  `);
};

/**
 * Starts tracking an anime that has not finished airing.
 *
 * Does nothing when the anime already has a check, so a pending check keeps
 * its time and progress.
 */
export const startTrackingAiring = async (anilistId: number) => {
	const job = new AiringJob({
		anilistId,
		attempt: 0,
		awaitedEpisode: null,
	});

	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${trackAiringTask},
      payload => ${job.json},
      job_key => ${job.key},
      job_key_mode => 'unsafe_dedupe',
      priority => ${airingCheckPriority}::int
    )
  `);
};

/** The graphile-worker task that watches AniKoto for one aired episode. */
export const pollAnikotoTask = "poll-anikoto";

/** Where watching AniKoto for an aired episode left off; see {@link pollAnikotoTask}. */
export interface PollPayload {
	anilistId: number;
	/** The aired episode AniKoto does not carry yet. */
	episode: number;
	/** `dub` when watching for the episode's dub rather than the episode itself. */
	language: "sub" | "dub";
	/** How many looks have already not found it. */
	attempt: number;
}

/**
 * Schedules the next look on AniKoto for an aired episode, or its dub,
 * replacing any pending one for the anime in that language. Runs at
 * {@link airingCheckPriority}, since a viewer may be waiting on the
 * episode.
 */
export const schedulePoll = async (payload: PollPayload, runAt: Date) => {
	let language = "";

	if (payload.language === "dub") {
		language = ":dub";
	}

	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${pollAnikotoTask},
      payload => json_build_object(
        'anilistId', ${payload.anilistId}::int,
        'episode', ${payload.episode}::float8,
        'language', ${payload.language}::text,
        'attempt', ${payload.attempt}::int
      ),
      run_at => ${runAt.toISOString()}::timestamptz,
      job_key => ${`anikoto-poll:${payload.anilistId}${language}`},
      job_key_mode => 'replace',
      priority => ${airingCheckPriority}::int
    )
  `);
};

/** The graphile-worker task that lays out and stores the series of one AniList entry. */
export const storeSeriesTask = "store-series";

/**
 * {@link storeSeriesTask} for a series a viewer is waiting on. Its own task
 * name lets a pool of workers that runs nothing else pick it up at once,
 * rather than after a slot among long catalogue jobs frees up; see
 * {@link scheduler.start}.
 */
export const storeNowTask = "store-series-now";

/**
 * How soon a series should be stored. graphile-worker runs lower numbers
 * first.
 *
 * - `waiting`: a viewer is waiting on it, such as a title a search found or
 *   a season whose episodes are open. Requests only read the database, so
 *   this runs ahead of everything else, airing checks and catalogue upkeep
 *   included; there are only ever a few such jobs.
 * - `current`: it changed just now, such as a title whose episode just
 *   aired. Airing checks, at {@link airingCheckPriority}, run ahead of it.
 * - `backfill`: warming the catalog, such as related titles, the release
 *   schedule, and new entries found by discovery. It waits for everything
 *   current, so a large backfill never delays new episodes.
 */
export type SeriesStorePriority = "waiting" | "current" | "backfill";

const seriesStorePriorities: Record<SeriesStorePriority, number> = {
	backfill: 10,
	current: 0,
	waiting: viewerWaitingPriority,
};

/**
 * Places among a viewer's results told apart by priority when `waiting`:
 * the first runs most urgently, the last of them at `waiting` itself.
 */
const rankedPlaces = 6;

/**
 * The graphile-worker priority of a series layout: see
 * {@link SeriesStorePriority}, with `waiting` ones told apart by `rank`
 * (see {@link scheduleSeriesStore}). Every `waiting` priority stays at or
 * below `waiting`, so it keeps the workers and AniList requests kept for
 * viewers.
 */
export const seriesStorePriority = (priority: SeriesStorePriority, rank = rankedPlaces - 1) => {
	let urgency = 0;

	if (priority === "waiting") {
		urgency = Math.min(rankedPlaces - 1, Math.max(0, rankedPlaces - 1 - rank));
	}

	return seriesStorePriorities[priority] - urgency;
};

/**
 * Queues laying out and storing the series an AniList entry belongs to.
 *
 * A job already waiting for the same entry keeps its place, and keeps its
 * priority when that is higher. A job already running is followed by a new
 * one, so a change made meanwhile is not lost.
 *
 * @param rank - Where a `waiting` entry is among the results the viewer
 *   waits on, from 0. Higher places run first, so a search for one title
 *   lays that title out before the looser matches it also found, which
 *   share AniList's limited requests.
 */
export const scheduleSeriesStore = async (
	anilistId: number,
	priority: SeriesStorePriority,
	rank?: number,
) => {
	const jobKey = `series:${anilistId}`;
	const kept = JobPriority.kept(jobKey, seriesStorePriority(priority, rank));
	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${kept.task(storeSeriesTask, storeNowTask)},
      payload => json_build_object('anilistId', ${anilistId}::int),
      job_key => ${jobKey},
      job_key_mode => 'preserve_run_at',
      priority => ${kept.sql}
    )
  `);
};

/**
 * Queues laying out the series of an AniList entry again, if it is stored.
 * Called as the entry airs, so new episodes, and TMDB listing episodes it
 * did not list before, reach the stored series, and when what the layout is
 * derived from changed.
 */
export const scheduleRefresh = async (
	anilistId: number,
	priority: Exclude<SeriesStorePriority, "waiting"> = "current",
) => {
	const jobKey = `series:${anilistId}`;
	const kept = JobPriority.kept(jobKey, seriesStorePriorities[priority]);
	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${kept.task(storeSeriesTask, storeNowTask)},
      payload => json_build_object('anilistId', ${anilistId}::int),
      job_key => ${jobKey},
      job_key_mode => 'preserve_run_at',
      priority => ${kept.sql}
    )
    where exists (select 1 from series where anilist_id = ${anilistId})
  `);
};

/** The graphile-worker task that looks one AniList entry up on every stream provider. */
export const lookupEpisodesTask = "look-up-episodes";

/** {@link lookupEpisodesTask} for episodes a viewer is waiting on; see {@link storeNowTask}. */
export const lookupNowTask = "look-up-episodes-now";

/**
 * Queues looking AniList entries up on every stream provider and storing
 * their episode lists, so episode listings can be read from the database.
 *
 * A job already waiting for the same entry keeps its place, and keeps its
 * priority when that is higher. Priorities are those of
 * {@link scheduleSeriesStore}: `waiting` when someone is viewing the entry's
 * episodes, `current` when its card is shown, `backfill` when its series was
 * just stored.
 */
export const scheduleEpisodeLookups = async (
	anilistIds: readonly number[],
	priority: SeriesStorePriority,
) => {
	if (anilistIds.length === 0) {
		return;
	}

	const ids = sql`array[${sql.join(
		[...new Set(anilistIds)].map((id) => sql`${id}`),
		sql`, `,
	)}]::int[]`;

	const kept = JobPriority.kept(
		sql`'episodes:' || listed.anilist_id`,
		seriesStorePriorities[priority],
	);

	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${new JobPriority(sql`entry.priority`).task(lookupEpisodesTask, lookupNowTask)},
      payload => json_build_object('anilistId', entry.anilist_id),
      job_key => 'episodes:' || entry.anilist_id,
      job_key_mode => 'preserve_run_at',
      priority => entry.priority
    )
    from (
      select listed.anilist_id, ${kept.sql} as priority
      from unnest(${ids}) as listed(anilist_id)
    ) as entry
  `);
};

/** The graphile-worker task that times a dub's subtitles to its speech; see `hearDub`. */
export const refineSubtitlesTask = "refine-subtitles";

/** The graphile-worker task that queues the next dub to listen to; see `backlog.next`. */
export const feedRefinementsTask = "feed-refinements";

/** The dub episode {@link refineSubtitlesTask} listens to. */
export interface RefineSubtitlesPayload {
	seriesId: string;
	episode: number;
	/**
	 * It belongs to a series someone plays in dub, so it is listened to even
	 * while someone streams; see `DueEpisode.played`.
	 */
	played: boolean;
}

/**
 * Asks for a dub episode to be listened to, unless that is already queued.
 * Jobs run one at a time in their own queue.
 */
export const requestRefinement = async (payload: RefineSubtitlesPayload) => {
	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${refineSubtitlesTask},
      payload => json_build_object(
        'seriesId', ${payload.seriesId}::text,
        'episode', ${payload.episode}::int,
        'played', ${payload.played}::boolean
      ),
      queue_name => 'refine-subtitles',
      job_key => ${`refine-subtitles:${payload.seriesId}:${payload.episode}`},
      job_key_mode => 'unsafe_dedupe',
      max_attempts => 3
    )
  `);
};

/**
 * Removes the listening jobs that failed every attempt, as one does when the
 * scheduler is killed during it each time (one it stops ends unrecorded
 * instead; see `refineCues`), and hands back their episodes. A job
 * whose payload names no episode is removed and logged. Left in
 * place until `prune-dead-jobs` runs, such a job keeps its episode's job key,
 * and `requestRefinement` queues nothing for a key that is taken.
 */
export const removeDeadRefinements = async () => {
	const removed = await db.execute<{
		payload: unknown;
	}>(sql`
    select removed.payload
    from graphile_worker.jobs dead
    cross join lateral graphile_worker.remove_job(dead.key) removed
    where dead.task_identifier = ${refineSubtitlesTask}
      and dead.attempts >= dead.max_attempts
      and dead.locked_at is null
      and dead.key is not null
  `);

	const episode = z.object({
		episode: z.number().int(),
		seriesId: z.string(),
	});

	return removed.flatMap(({ payload }) => {
		const parsed = episode.safeParse(payload);

		if (!parsed.success) {
			console.warn(
				`Removed a dead refine job with a payload of no episode: ${JSON.stringify(payload)}`,
			);

			return [];
		}

		return [parsed.data];
	});
};

/** Whether a dub is being listened to, or one is queued to be. */
export const isRefining = async () => {
	const [row] = await db.execute<{
		refining: boolean;
	}>(sql`
    select exists (
      select 1 from graphile_worker.jobs
      where task_identifier = ${refineSubtitlesTask}
        and (locked_at is not null or attempts < max_attempts)
    ) as "refining"
  `);

	return row?.refining ?? false;
};

/** The graphile-worker task that finds where an episode's theme songs play; see `findSongs`. */
export const detectSegmentsTask = "detect-skip-segments";

/** The episode {@link detectSegmentsTask} looks at. */
export interface SkipDetectionPayload {
	seriesId: string;
	episode: number;
	/**
	 * Asked for ahead of the episode being played, rather than by its own
	 * playback, so an episode already looked at is passed over without
	 * resolving its videos.
	 */
	ahead?: boolean;
}

/**
 * Asks for an episode's theme songs to be looked for in its videos, unless
 * that is already queued. Jobs run one at a time in their own queue, since
 * each reads several minutes of every video, and the job itself passes over
 * videos already looked at.
 */
export const requestSkipDetection = async (payload: SkipDetectionPayload) => {
	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${detectSegmentsTask},
      payload => json_build_object(
        'seriesId', ${payload.seriesId}::text,
        'episode', ${payload.episode}::int,
        'ahead', ${payload.ahead ?? false}::boolean
      ),
      queue_name => 'detect-skip-segments',
      job_key => ${`detect-skip-segments:${payload.seriesId}:${payload.episode}`},
      job_key_mode => 'unsafe_dedupe',
      max_attempts => 3,
      priority => 10
    )
  `);
};

/** The graphile-worker task that looks at a series' subtitle languages; see `probeSubtitleLanguages`. */
export const probeSubtitlesTask = "probe-subtitles";

/**
 * Asks for a look at which subtitle languages a series' streams have, unless
 * that is already queued. It waits behind episode lookups, which share its
 * workers, since nobody waits on it.
 */
export const requestSubtitleProbe = async (seriesId: string) => {
	await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${probeSubtitlesTask},
      payload => json_build_object('seriesId', ${seriesId}::text),
      job_key => ${`probe-subtitles:${seriesId}`},
      job_key_mode => 'unsafe_dedupe',
      max_attempts => 3,
      priority => 10
    )
  `);
};

/** The graphile-worker task that upscales one backdrop; see `titleBackdropUpscale`. */
export const upscaleBackdropTask = "upscale-backdrop";

/** Which upscale {@link upscaleBackdropTask} makes. */
export interface UpscaleBackdropPayload {
	id: string;
}

/** A job can still finish if it has an attempt left or is running its last attempt. */
export const hasLiveUpscale = (id: string | SQLWrapper) => sql<boolean>`exists (
    select 1 from graphile_worker.jobs
    where key = 'upscale-backdrop:' || ${id}::text
      and task_identifier = ${upscaleBackdropTask}
      and (locked_at is not null or attempts < max_attempts)
  )`;

/**
 * A job is running the upscale now. A scheduler that stopped mid-upscale
 * holds its lock for a minute or two more, until a running scheduler sees it
 * stopped and releases it.
 */
export const isUpscaling = (id: string | SQLWrapper) => sql<boolean>`exists (
    select 1 from graphile_worker.jobs
    where key = 'upscale-backdrop:' || ${id}::text
      and task_identifier = ${upscaleBackdropTask}
      and locked_at is not null
  )`;

/**
 * Queues an upscale in the same transaction that locks or creates its row.
 * A pending request keeps its live job, including a running final attempt.
 * An explicit retry after failure queues a new attempt even if the previous
 * job still holds its lock while reporting completion to Graphile Worker.
 *
 * Upscales run one at a time and each takes minutes, so a remake
 * waits behind every upscale a viewer asked for. An upscale records its own
 * failures instead of throwing, so a job only loses an attempt when the
 * scheduler stops in the middle of it, as every deploy and reboot does; it
 * then starts again once the stopped worker's lock is released.
 */
export const requestUpscale = async (
	tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
	payload: UpscaleBackdropPayload,
	options: {
		/** Queue a new attempt even when the upscale already has a live job. */
		newAttempt: boolean;
		/** Whether this makes again an upscale an older version of the upscaling made. */
		remake: boolean;
	},
) => {
	let priority = 0;

	if (options.remake) {
		priority = 10;
	}

	await tx.execute(sql`
    select graphile_worker.add_job(
      identifier => ${upscaleBackdropTask},
      payload => json_build_object('id', ${payload.id}::text),
      queue_name => 'upscale-backdrop',
      job_key => 'upscale-backdrop:' || ${payload.id}::text,
      job_key_mode => 'replace',
      max_attempts => 3,
      priority => ${priority}::int
    )
    where ${options.newAttempt}::boolean or not ${hasLiveUpscale(payload.id)}
  `);
};
