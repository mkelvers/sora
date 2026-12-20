import { hour, minute, defined } from "@sora/shared";

import type { AnimeStatus } from "../../catalog/models/anime";
import { AiringSchedule } from "./airing-schedule";

/** What one airing check learned about an anime. */
export interface AiringState {
	status: AnimeStatus | null;
	/** When AniList expects the next episode, if it has announced one. */
	nextAt: Date | null;
	/**
	 * The latest episode AniList says has aired, or `null` when none has, or
	 * when AniKoto does not carry the anime, so there is none to wait for.
	 */
	latestAiredEpisode: number | null;
	/** The latest episode AniKoto carries, or `null` when it carries none. */
	latestReleasedEpisode: number | null;
	/** AniList's start date: `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`, in Japan time. */
	startDate: string | null;
}

/** Where the previous check left off; see `TrackAiringPayload`. */
export interface AiringProgress {
	awaitedEpisode: number | null;
	attempt: number;
}

/** When to check again, and what that check is waiting for. */
export type AiringPlan =
	| {
			done: true;
	  }
	| {
			done: false;
			runAt: Date;
			awaitedEpisode: number | null;
			attempt: number;
	  };

/**
 * Waits between checks for an episode that has aired but that AniKoto does
 * not carry yet. It usually has subs within hours, sometimes a day later;
 * the last delay repeats.
 */
const retryDelaysMs = [
	15 * minute,
	30 * minute,
	hour,
	2 * hour,
	4 * hour,
	8 * hour,
	12 * hour,
] as const;

/**
 * Checks for one episode stop after this many attempts, about three days
 * after it aired. The next broadcast starts a new round for the next episode.
 */
export const maximumReleaseAttempts = 11;

/**
 * The next check is the earliest of a retry for a missing episode, the next broadcast, premiere
 * day, and a routine check.
 * Tracking ends once every aired episode is released or {@link maximumReleaseAttempts} is
 * reached.
 */
export const planNextCheck = (
	state: AiringState,
	progress: AiringProgress,
	now: Date,
): AiringPlan => {
	const behind =
		state.latestAiredEpisode !== null &&
		(state.latestReleasedEpisode ?? 0) < state.latestAiredEpisode;

	let awaitedEpisode: number | null = null;
	let attempt = 0;
	let retryAt: Date | null = null;

	if (behind) {
		awaitedEpisode = state.latestAiredEpisode;
	}

	const isSameEpisode = awaitedEpisode !== null && awaitedEpisode === progress.awaitedEpisode;

	if (isSameEpisode) {
		attempt = progress.attempt + 1;
	}

	const isRetrying = awaitedEpisode !== null && attempt < maximumReleaseAttempts;

	if (isRetrying) {
		const delayMs = defined(retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)]);
		retryAt = new Date(now.getTime() + delayMs);
	}

	if (state.status === "FINISHED" || state.status === "CANCELLED") {
		if (retryAt) {
			return {
				attempt,
				awaitedEpisode,
				done: false,
				runAt: retryAt,
			};
		}

		return {
			done: true,
		};
	}

	let runAt = new AiringSchedule(state, now).next;

	if (retryAt && retryAt < runAt) {
		runAt = retryAt;
	}

	return {
		attempt,
		awaitedEpisode,
		done: false,
		runAt,
	};
};

/**
 * Adds the episodes AnimeSchedule lists as released after `latest`, such as the second of a
 * double premiere.
 * Only an unbroken run counts, because it numbers some long-running shows differently.
 */
export const extendThroughReleased = (latest: number, released: readonly number[]) => {
	const episodes = new Set(released);
	let through = latest;

	while (episodes.has(through + 1)) {
		through += 1;
	}

	return through;
};
