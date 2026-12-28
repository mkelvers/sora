import type { FranchisePart, Progress, SeriesProgress } from "@sora/sdk";

type StoryPart = Pick<FranchisePart, "series_id" | "next_series_id" | "episode_count" | "format">;

interface StorySeries {
	id: string;
	episode_count: number;
	seasons: readonly StoryPart[];
	specials: readonly StoryPart[];
}

export const storyContinuation = (
	series: Pick<StorySeries, "id" | "seasons" | "specials">,
): StoryPart | undefined => {
	const parts = [...series.seasons, ...series.specials];
	const current = parts.find((part) => part.series_id === series.id);

	if (!current?.next_series_id) {
		return undefined;
	}

	return parts.find((part) => part.series_id === current.next_series_id && part.episode_count > 0);
};

export const nextEpisodeAddress = (
	series: StorySeries,
	episode: number,
	nextWithinTitle: number | null | undefined,
):
	| {
			seriesId: string;
			episode: string;
	  }
	| undefined => {
	if (nextWithinTitle) {
		return {
			episode: String(nextWithinTitle),
			seriesId: series.id,
		};
	}

	if (episode !== series.episode_count) {
		return undefined;
	}

	const next = storyContinuation(series);

	if (next) {
		return {
			episode: "1",
			seriesId: next.series_id,
		};
	}

	return undefined;
};

export const autoplayAddress = (
	series: StorySeries,
	episode: number,
	nextWithinTitle: number | null | undefined,
	progress:
		| (Pick<SeriesProgress, "finished" | "rewatch_started_at"> & {
				episodes: readonly Pick<Progress, "episode" | "finished">[];
		  })
		| undefined,
) => {
	const others = progress?.episodes.filter(
		(played) => played.finished && played.episode !== episode,
	);

	const finishesTitle =
		others !== undefined &&
		!progress?.finished &&
		!progress?.rewatch_started_at &&
		others.length >= series.episode_count - 1;

	if (finishesTitle) {
		return nextEpisodeAddress(series, series.episode_count, null);
	}

	return nextEpisodeAddress(series, episode, nextWithinTitle);
};
