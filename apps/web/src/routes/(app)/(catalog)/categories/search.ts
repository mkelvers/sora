/** Matches category names and values using case-insensitive, ordered characters. */
export class CategorySearch {
	readonly #words: string[];
	readonly #term: string;

	constructor(query: string) {
		this.#term = query.toLowerCase().trim().replaceAll(/\s+/gu, " ");
		this.#words = this.#term.split(" ");
	}

	get studioQuery() {
		const name = this.#term.replace(/^studios(?: |$)/u, "");

		if (name.length > 100 || /^(?:genres|tags)(?: |$)/u.test(this.#term)) {
			return "";
		}

		return name;
	}

	suggestions({
		genres,
		tags,
		studios,
	}: {
		genres: string[];
		tags: { name: string }[];
		studios: string[];
	}) {
		const section = /^(?<section>genres|tags|studios) /u.exec(this.#term)?.groups?.section;
		let term = this.#term;

		if (section) {
			term = term.slice(section.length + 1);
		}

		if (term.length < 2) {
			return [];
		}

		const candidates = [
			...genres.map((name) => ({
				kind: "Genre",
				name,
				preset: { genres: [name] },
			})),
			...tags.map(({ name }) => ({
				kind: "Tag",
				name,
				preset: { tags: [name] },
			})),
			...studios.map((name) => ({
				kind: "Studio",
				name,
				preset: { studios: [name] },
			})),
		];

		const rank = (name: string) => {
			const normalized = name.toLowerCase();

			if (normalized === term) {
				return 0;
			}

			if (normalized.startsWith(term)) {
				return 1;
			}

			return 2;
		};

		return candidates
			.filter(({ kind, name }) => {
				if (section && section !== `${kind.toLowerCase()}s`) {
					return false;
				}

				return name.toLowerCase().includes(term);
			})
			.toSorted((left, right) => rank(left.name) - rank(right.name))
			.slice(0, 3);
	}

	matches(label: string, section = ""): boolean {
		const text = label.toLowerCase();
		const group = section.toLowerCase();

		return this.#words.every((word) => {
			if (group === word) {
				return true;
			}

			let position = 0;

			for (const character of word) {
				const found = text.indexOf(character, position);

				if (found === -1) {
					return false;
				}

				position = found + 1;
			}

			return true;
		});
	}
}
