import type { LibraryExport } from "../../models/transfer";

type Title = LibraryExport["titles"][number];

export const summarizeTaste = (
	titles: readonly Pick<Title, "genres" | "my_rating_out_of_5" | "status">[],
): LibraryExport["taste_by_genre"] => {
	const genres = new Set(titles.flatMap((title) => title.genres));

	return [...genres]
		.map((genre) => {
			const members = titles.filter((title) => title.genres.includes(genre));
			const rated = members.flatMap((title) => title.my_rating_out_of_5 ?? []);
			let average: number | null = null;

			if (rated.length) {
				const total = rated.reduce((sum, rating) => sum + rating, 0);
				average = Math.round((total / rated.length) * 10) / 10;
			}

			return {
				completed: members.filter((title) => title.status === "completed").length,
				dropped: members.filter((title) => title.status === "dropped").length,
				genre,
				my_average_rating_out_of_5: average,
				titles: members.length,
			};
		})
		.toSorted(
			(left, right) => right.titles - left.titles || left.genre.localeCompare(right.genre, "en"),
		);
};
