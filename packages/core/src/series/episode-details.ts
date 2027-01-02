import type { SeriesEpisode } from "./series";

type Details = Pick<
	SeriesEpisode,
	"airDate" | "overview" | "runtimeMinutes" | "stillUrl" | "title"
>;

export const placeholderTitle = /^episode [0-9]+$/iu;

export const episodeDetails = (
	incoming: Omit<Details, "stillUrl"> & { stillUrl: string | null | undefined },
	fallback?: Details,
) => {
	const { stillUrl = fallback?.stillUrl, title: incomingTitle } = incoming;
	let title = fallback?.title;

	if (incomingTitle !== null && !placeholderTitle.test(incomingTitle)) {
		title = incomingTitle;
	}

	return {
		airDate: incoming.airDate ?? fallback?.airDate,
		overview: incoming.overview ?? fallback?.overview,
		runtimeMinutes: incoming.runtimeMinutes ?? fallback?.runtimeMinutes,
		stillUrl,
		title,
	};
};
