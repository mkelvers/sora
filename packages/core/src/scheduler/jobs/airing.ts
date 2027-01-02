import { attempt, minute } from "@sora/shared";
import { sql } from "drizzle-orm";
import type { Task } from "graphile-worker";
import { z } from "zod";

import { catalog } from "../../catalog/queries/anime";
import { db } from "../../database/client";
import { UnknownAnimeError } from "../../errors";
import { watchlist } from "../../library/watchlist/watchlist";
import { playableCount } from "../../series/episodes";
import { store } from "../../series/store";
import { parseInput } from "../payload";
import {
	airingCheckPriority,
	scheduleAiringCheck,
	schedulePoll,
	scheduleRefresh,
	trackAiringTask,
} from "../queue";
import { planNextCheck } from "./airing-plan";
import type { AiringState } from "./airing-plan";
import { Tracked } from "./tracked";

export const track = async (
	rawPayload: Parameters<Task>[0],
	helpers: Pick<Parameters<Task>[1], "logger">,
) => {
	const payload = parseInput(
		z.object({
			anilistId: z.number().int().positive(),
			attempt: z.number().int().nonnegative(),
			awaitedEpisode: z.number().nullable(),
		}),
		rawPayload,
	);

	const before = await attempt(catalog.anime(payload.anilistId), UnknownAnimeError);

	if (before.error) {
		helpers.logger.warn(`Anime ${payload.anilistId} is gone from AniList; no longer tracking it`);

		return;
	}

	const anime = await attempt(catalog.refresh(payload.anilistId), UnknownAnimeError);

	if (anime.error) {
		helpers.logger.warn(`Anime ${payload.anilistId} is gone from AniList; no longer tracking it`);

		return;
	}

	const tracked = new Tracked(anime.data);
	const episodesBefore = await tracked.aniKoto();
	const releasedBefore = episodesBefore.latest;
	await tracked.refresh(helpers.logger);
	const onAniKoto = await tracked.aniKoto();

	const isChanged =
		onAniKoto.latest !== releasedBefore ||
		JSON.stringify(tracked.layout) !== JSON.stringify(new Tracked(before.data).layout);

	// Each layout costs AniList requests that every other job waits on.
	if (isChanged) {
		await scheduleRefresh(anime.data.id);
	}

	await watchlist.followRelease(anime.data.id, {
		before: episodesBefore.numbers,
		now: onAniKoto.numbers,
		total: anime.data.episodes,
	});

	let latestAired: AiringState["latestAiredEpisode"] = null;
	let nextAt: Date | null = null;

	// An anime AniKoto does not carry has no episode to wait for; the
	// half-hourly look picks it up once AniKoto adds it.
	if (onAniKoto.carried) {
		latestAired = await tracked.latestAired();
	}

	if (anime.data.nextEpisode) {
		nextAt = new Date(anime.data.nextEpisode.airingAt);
	}

	const plan = planNextCheck(
		{
			latestAiredEpisode: latestAired,
			latestReleasedEpisode: onAniKoto.latest,
			nextAt,
			startDate: anime.data.startDate,
			status: anime.data.status,
		},
		payload,
		new Date(),
	);

	if (plan.done) {
		const { episodes: total, status } = anime.data;

		// Short of AniList's count, a finished series is only done once waiting for the rest was given
		// up. One that has them all was completed as it ended, and may be set back to watching since.
		const isLeftShort =
			status === "FINISHED" && onAniKoto.carried && (onAniKoto.latest ?? 0) < (total ?? 0);

		if (isLeftShort) {
			const playable = await playableCount(anime.data.id);
			const stored = await store.ids([anime.data.id]);
			const seriesId = stored.get(anime.data.id);

			if (playable !== null && seriesId) {
				await watchlist.followEnding(seriesId, playable);
			}
		}

		helpers.logger.info(`Anime ${anime.data.id} has finished airing; no longer tracking it`);

		return;
	}

	// A newly aired episode is watched for on AniKoto from five minutes on,
	// between the tracker's own checks.
	if (plan.awaitedEpisode !== null && plan.attempt === 0) {
		await schedulePoll(
			{
				anilistId: anime.data.id,
				attempt: 0,
				episode: plan.awaitedEpisode,
				language: "sub",
			},
			new Date(Date.now() + 5 * minute),
		);
	}

	await scheduleAiringCheck(
		{
			anilistId: anime.data.id,
			attempt: plan.attempt,
			awaitedEpisode: plan.awaitedEpisode,
		},
		plan.runAt,
	);
};

export const checkChangedStatuses = async (): Promise<number> => {
	// A check at the minute of a premiere still reads the old status, then waits
	// for the next episode. Each change on AniList brings one check forward, so a
	// status AniList's details disagree with is not asked for every hour.
	const checked = await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${trackAiringTask},
      payload => json_build_object('anilistId', series.anilist_id, 'awaitedEpisode', null, 'attempt', 0),
      job_key => 'airing:' || series.anilist_id,
      job_key_mode => 'replace',
      priority => ${airingCheckPriority}::int
    )
    from series
    inner join anime_search on anime_search.anilist_id = series.anilist_id
    inner join anime on anime.anilist_id = series.anilist_id
    where anime_search.status is distinct from series.status
      and anime_search.updated_at > anime.refreshed_at
  `);

	return checked.length;
};

/** The graphile-worker task that restarts tracking for airing anime that lost their check. */
export const reviveChecksTask = "revive-airing-checks";

export const reviveChecks: Task = async (_payload, helpers) => {
	const revived = await db.execute(sql`
    select graphile_worker.add_job(
      identifier => ${trackAiringTask},
      payload => json_build_object('anilistId', anime.anilist_id, 'awaitedEpisode', null, 'attempt', 0),
      job_key => 'airing:' || anime.anilist_id,
      job_key_mode => 'replace',
      priority => ${airingCheckPriority}::int
    )
    from anime
    where anime.status in ('RELEASING', 'NOT_YET_RELEASED', 'HIATUS')
      and not exists (
        select 1
        from graphile_worker.jobs
        where jobs.key = 'airing:' || anime.anilist_id
          and jobs.attempts < jobs.max_attempts
      )
  `);

	if (revived.length > 0) {
		helpers.logger.info(`Revived airing checks for ${revived.length} anime`);
	}
};
