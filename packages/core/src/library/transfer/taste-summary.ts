import type { RichLibraryExport } from "../../models/transfer";

/** Counts explicit ratings without treating viewing activity as approval. */
export const summarizeTaste = ({
	titles,
	ratings,
	watchlist,
}: Pick<RichLibraryExport, "titles" | "ratings" | "watchlist">): RichLibraryExport["taste"] => {
	const ratingsById = new Map(ratings.map((entry) => [entry.anilist_id, entry.rating]));
	const statuses = new Map(watchlist.map((entry) => [entry.anilist_id, entry.status]));

	const groups = (dimension: "genres" | "tags") => {
		const members = new Map<string, Set<number>>();

		for (const title of titles) {
			const { metadata } = title;

			if (!metadata) {
				continue;
			}

			let names = metadata.genres;

			if (dimension === "tags") {
				names = metadata.tags.filter((tag) => tag.rank >= 60).map((tag) => tag.name);
			}

			for (const name of names) {
				const ids = members.get(name) ?? new Set<number>();
				ids.add(title.anilist_id);
				members.set(name, ids);
			}
		}

		return [...members.entries()]
			.toSorted(([left], [right]) => left.localeCompare(right))
			.map(([name, ids]) => {
				const anilistIds = [...ids].toSorted((left, right) => left - right);

				const scores = anilistIds.flatMap((id) => {
					const rating = ratingsById.get(id);

					if (rating === undefined) {
						return [];
					}

					return [rating];
				});

				let averageRating: number | null = null;

				if (scores.length) {
					averageRating = scores.reduce((sum, score) => sum + score, 0) / scores.length;
				}

				return {
					anilist_ids: anilistIds,
					average_rating: averageRating,
					completed_count: anilistIds.filter((id) => statuses.get(id) === "completed").length,
					dropped_count: anilistIds.filter((id) => statuses.get(id) === "dropped").length,
					name,
					rated_count: scores.length,
					title_count: anilistIds.length,
				};
			});
	};

	let averageRating: number | null = null;

	if (ratings.length) {
		averageRating = ratings.reduce((sum, entry) => sum + entry.rating, 0) / ratings.length;
	}

	return {
		average_rating: averageRating,
		genres: groups("genres"),
		interpretation: [
			"Ratings are the profile's personal opinion, from 1 star (lowest) to 5 stars (highest). An absent rating is unknown, not zero.",
			"Averages use explicit ratings only. Completed, dropped, planned and partially watched titles do not imply approval or dislike.",
			"Each group counts distinct AniList entries, including unrated titles. Separate seasons can belong to the same franchise; use titles.franchise_key to check repeated evidence.",
			"Genre groups use all cached genres. Tag groups use non-spoiler tags with rank at least 60. Titles without cached metadata cannot contribute to groups.",
			"Small rated_count values are weak evidence. Genres and tags overlap; these associations do not explain why a title was liked or disliked.",
			"History records the latest saved progress per episode and current rewatch, including imported or manually marked episodes. It is not a complete log of viewing sessions or past rewatches.",
		],
		rated_count: ratings.length,
		tags: groups("tags"),
	};
};
