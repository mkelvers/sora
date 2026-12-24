import type { Progress } from "@sora/sdk";

export interface EpisodeAddress {
	episode: string;
	seriesId: string;
}

export const fromPath = (pathname: string): EpisodeAddress | undefined => {
	const found = /^\/series\/(?<seriesId>[^/]+)\/watch\/(?<episode>\d+)$/u.exec(pathname)?.groups;

	if (!found?.episode || !found.seriesId) {
		return undefined;
	}

	return {
		episode: found.episode,
		seriesId: decodeURIComponent(found.seriesId),
	};
};

export const resumePosition = (progress: Progress | null | undefined) => {
	if (progress && !progress.finished) {
		return progress.position_seconds;
	}

	return 0;
};

export const prepareNextFrom = (duration: number, ending: number | undefined) => {
	const beforeEnding = 20;

	if (ending === undefined) {
		return duration - 120;
	}

	return Math.min(ending - beforeEnding, duration - 60);
};
