import type { WatchlistStatus } from "../../models/library";

/** What {@link afterPlayback} needs to know about one play of an episode. */
export interface Playback {
	/** Whether the user finished the episode. */
	finished: boolean;
	/** Whether the series has finished airing. */
	hasEnded: boolean;
	/** Whether the series has no episode after this one. */
	isLast: boolean;
	/** Whether every other episode has been finished too; see `titles.expectedEpisodes`. */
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

	// The first viewing's episodes stay finished during a rewatch, so only the last one ends it.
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
