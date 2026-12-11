import { getGenres, getTags, getStudios } from "../catalog.remote";
import { CategorySearch } from "./search";

export const categorySuggestions = (term: string) => {
	if (term.trim().length < 2) {
		return {
			incomplete: false,
			items: [],
			loading: false,
		};
	}

	const search = new CategorySearch(term);
	const genres = getGenres();
	const tags = getTags();
	let studios;

	if (search.studioQuery) {
		studios = getStudios(search.studioQuery);
	}

	const queries = [genres, tags, studios];

	return {
		incomplete: queries.some((query) => query?.error),
		items: search.suggestions({
			genres: genres.current ?? [],
			studios: studios?.current ?? [],
			tags: tags.current ?? [],
		}),
		loading: queries.some((query) => query?.loading),
	};
};
