import type { WatchlistStatus } from "../../models/library";

/** What {@link afterPlayback} needs to know about one play of an episode. */
export interface Playback {
	/** Whether the user finished the episode. */
	finished: boolean;
	/** Whether the series has finished airing. */
	hasEnded: boolean;
	/** Whether the episode is the last one the series lists. */
	isLast: boolean;
	/** Whether every other listed episode has been finished too. */
	playedThrough: boolean;
	/** Whether the user is watching the series again. */
	rewatching: boolean;
}

export const afterPlayback = (
	current: WatchlistStatus | null,
	playback: Playback,
): WatchlistStatus => {
	// A rewatch never undoes a completed series.
	if (current === "completed") {
		return current;
	}

	// A rewatch has every episode finished from its start, so only the last one ends it.
	const watchedToEnd =
		playback.finished &&
		playback.hasEnded &&
		playback.playedThrough &&
		(playback.isLast || !playback.rewatching);

	if (watchedToEnd) {
		return "completed";
	}

	// Trying part of an episode is not picking a dropped series back up.
	if (current === "dropped" && !playback.finished) {
		return current;
	}

	return "watching";
};
