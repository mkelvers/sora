interface SearchLocation {
	readonly pathname: string;
	readonly searchParams: Pick<URLSearchParams, "get">;
}

export const editedSearchHref = (
	term: string,
	current: SearchLocation,
	pending: SearchLocation = current,
) => {
	const unchanged =
		current.pathname !== "/search" ||
		pending.pathname !== "/search" ||
		term === (pending.searchParams.get("q") ?? "");

	if (unchanged) {
		return;
	}

	if (term) {
		return `/search?q=${encodeURIComponent(term)}`;
	}

	return "/search";
};
