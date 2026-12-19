import { attempt, second } from "@sora/shared";
import type { Task } from "graphile-worker";
import { z } from "zod";

import { UnknownEpisodeError, UnknownSeriesError } from "../../errors";
import { heavyWork } from "../../heavy-work";
import { probeSubtitleLanguages } from "../../playback/streams/resolve";
import { recordSubtitleLanguages } from "../../playback/streams/subtitle-languages";
import { backlog } from "../../playback/subtitles/backlog";
import { YieldedError } from "../../playback/subtitles/download";
import { hearDub } from "../../playback/subtitles/listen";
import { saveRefinement } from "../../playback/subtitles/store";
import { Causes } from "../causes";
import { parseInput } from "../payload";
import { isRefining, removeDeadRefinements, requestRefinement } from "../queue";

/**
 * Times the sub's subtitles to when the dub's actors say them, by hearing
 * the dub with whisper.cpp, and stores where each line goes; see `hearDub`.
 * Playback uses it from then on. How it went is recorded for the episode, so
 * the backlog moves on (see `backlog.next`); a failure is recorded rather
 * than thrown, and tried again later. A job the scheduler stops, while it
 * waits for the battery or memory, downloads or listens, ends without
 * recording anything, and `backlog.next` picks the episode again. Only a
 * scheduler killed outright leaves a job for graphile-worker to run again.
 *
 * It waits for the battery and memory before it resolves the streams, so
 * their URLs are fresh when the audio downloads. An episode that is not `played` is left
 * for later, unrecorded, when someone is streaming, before or while its audio
 * downloads.
 */
export const refineCues = async (
	payload: Parameters<Task>[0],
	{ abortSignal, logger }: Pick<Parameters<Task>[1], "abortSignal" | "logger">,
) => {
	const request = parseInput(
		z.object({
			episode: z.number().int().positive(),
			played: z.boolean().default(true),
			seriesId: z.string().min(1),
		}),
		payload,
	);

	const episode = `${request.seriesId} ${request.episode}`;

	// Waiting for the battery and memory gives up once the scheduler stops;
	// the episode stays due, unrecorded.
	const allowed = await attempt(heavyWork.untilAllowed(abortSignal));

	if (abortSignal.aborted) {
		logger.info(`Left ${episode} for later: the scheduler stops`);

		return;
	}

	if (allowed.error) {
		throw allowed.error;
	}

	const keepGoing = async () => request.played || !(await backlog.streaming());

	if (!(await keepGoing())) {
		logger.info(`Left ${episode} for later: someone is streaming`);

		return;
	}

	const startedAt = performance.now();

	const { data: heard, error } = await attempt(
		hearDub(request, {
			keepGoing,
			signal: abortSignal,
		}),
	);

	// Stopped by the scheduler, not failed: nothing is recorded, so no backoff.
	if (error && abortSignal.aborted) {
		logger.info(`Left ${episode} for later: the scheduler stops`);

		return;
	}

	if (error instanceof YieldedError) {
		logger.info(`Left ${episode} for later: ${error.message}`);

		return;
	}

	if (error) {
		await backlog.record(request, "failed");
		logger.info(`Could not listen to ${episode}: ${new Causes(error).described.message}`);

		return;
	}

	if (!heard) {
		// Mark the episode done without overwriting any earlier fallback timing.
		await backlog.record(request, "unmatched");
		logger.info(`${episode}: the dub already has English dialogue`);

		return;
	}

	if (heard.missingSeconds > 0) {
		logger.info(`${episode}: the dub lacks ${heard.missingSeconds.toFixed(1)} s of sound`);
	}

	await saveRefinement(heard.key, heard.refinement);

	if (!heard.refinement) {
		await backlog.record(request, "unmatched");
		logger.info(`${episode}: the dub does not speak the sub's script`);

		return;
	}

	await backlog.record(request, "retimed");
	logger.info(
		`${episode}: ${heard.refinement.anchors.length} lines timed to the dub in ${Math.round((performance.now() - startedAt) / second)} s, ${Math.round(heard.downloaded / 1e6)} MB downloaded`,
	);
};

/**
 * Queues the next dub to listen to from the backlog (see `backlog.next`),
 * when none is being listened to or queued. Runs every couple of minutes, so
 * the backlog is fed one episode at a time, and never more than one is queued.
 *
 * A job that failed every attempt is removed first and its episode recorded
 * as failed, so it waits like any failure, and the backlog moves on rather
 * than picking it again for a job that cannot be queued.
 */
export const feedRefinements = async () => {
	const dead = await removeDeadRefinements();

	await Promise.all(dead.map((episode) => backlog.record(episode, "failed")));

	if (await isRefining()) {
		return;
	}

	const next = await backlog.next();

	if (next) {
		await requestRefinement(next);
	}
};

/**
 * Looks at which subtitle languages a series' first episode streams with,
 * for a series nobody has played yet; see `probeSubtitleLanguages`. A series
 * without a first episode stores none, so it is not asked about again.
 */
export const probeLanguages: Task = async (payload, helpers) => {
	const { seriesId } = parseInput(
		z.object({
			seriesId: z.string().min(1),
		}),
		payload,
	);

	const { data, error } = await attempt(
		probeSubtitleLanguages({
			episode: 1,
			seriesId,
		}),
		UnknownEpisodeError,
		UnknownSeriesError,
	);

	if (error instanceof UnknownEpisodeError) {
		await recordSubtitleLanguages(seriesId, []);
	}

	if (error) {
		helpers.logger.info(`No subtitles to look at for ${seriesId}: ${error.message}`);

		return;
	}

	helpers.logger.info(`${seriesId} has subtitles in ${data.join(", ") || "no language"}`);
};
