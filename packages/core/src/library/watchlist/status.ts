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

export const afterPlayback = (
	current: WatchlistStatus | null,
	playback: Playback,
): WatchlistStatus => {
	// A rewatch never undoes a completed series.
	if (current === "completed") {
		return current;
	}

	// Jumping to the finale alone says nothing about the other episodes.
	const watchedToEnd = playback.finished && playback.isFinale && playback.playedThrough;

	if (watchedToEnd) {
		return "completed";
	}

	// Trying part of an episode is not picking a dropped series back up.
	if (current === "dropped" && !playback.finished) {
		return current;
	}

	return "watching";
};
