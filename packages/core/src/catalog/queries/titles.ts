/**
 * The year or format AniList puts in parentheses after a title to tell a
 * remake from the original, as in "Hunter x Hunter (2011)" or "JoJo's
 * Bizarre Adventure (TV)". Nobody types it, so it does not count against a
 * match.
 */
export const disambiguator = /\s*\((?:\d{4}|TV|OVA|ONA|Movie)\)\s*$/iu;

export const normalize = (title: string) =>
	title
		.normalize("NFKD")
		.replaceAll(/\p{M}/gu, "")
		.toLowerCase()
		.replaceAll(/[×✕]/gu, " x ")
		.replaceAll(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

export const searchText = (titles: readonly (string | null)[]) => {
	const normalized = [
		...new Set(
			titles.flatMap((title) => {
				if (title) {
					return [normalize(title)];
				}

				return [];
			}),
		),
	].filter((title) => title.length > 0);

	const initials = titles.flatMap((title) => {
		if (!title) {
			return [];
		}

		return [title, title.replace(disambiguator, "")].flatMap((spelling) => {
			const words = normalize(spelling).split(" ");

			if (words.length >= 2) {
				return [words.map((word) => word[0]).join("")];
			}

			return [];
		});
	});

	return [...normalized, ...new Set(initials)].join(" | ");
};
