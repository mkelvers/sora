import type { WatchlistStatus } from "../../models/library";

/** What {@link afterPlayback} needs to know about one play of an episode. */
export interface Playback {
	/** Whether the user finished the episode. */
	finished: boolean;
	/**
	 * Whether the episode is the series' last: the series has finished
	 * airing, and the episode's number is the episode count AniList gives it.
	 */
	isFinale: boolean;
	/** Whether every other listed episode has been finished too. */
	playedThrough: boolean;
}

/**
 * The watchlist status after playing an episode, or `null` when the series stays off it.
 * - A completed series stays completed, so a rewatch never undoes it.
 * - The finale completes a series only when every other episode is finished too.
 */
export const afterPlayback = (
	current: WatchlistStatus | null,
	playback: Playback,
): WatchlistStatus | null => {
	if (current === "completed") {
		return current;
	}

	const watchedToEnd = playback.finished && playback.isFinale && playback.playedThrough;

	if (watchedToEnd) {
		return "completed";
	}

	if (current && playback.finished) {
		return "watching";
	}

	return current;
};
