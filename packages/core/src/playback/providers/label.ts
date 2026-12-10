/**
 * The label a provider gives a subtitle track, such as `Portuguese (- Português (Brasil))`
 * or `Spanish (Spanish - [ToonsHub] (Latin America))`.
 */
export class Label {
	/** Language subtags by their English name, such as `swedish` → `sv`, lowercased without accents. */
	static readonly #languages = Label.#names("language", [
		...Array.from({
			length: 26 * 26,
		}).map((_, index) => String.fromCodePoint(97 + Math.floor(index / 26), 97 + (index % 26))),
		// Languages with no two-letter code that providers label tracks in.
		"fil",
	]);

	/**
	 * Region and script subtags by the names labels give them: English region
	 * names, such as `brazil` → `BR`, and the native spellings, adjectives and
	 * short forms seen in labels.
	 */
	static readonly #places = new Map([
		...Label.#names("region", [
			...Array.from({
				length: 26 * 26,
			}).map((_, index) => String.fromCodePoint(65 + Math.floor(index / 26), 65 + (index % 26))),
			"419",
		]),
		...Object.entries({
			brasil: "BR",
			brazilian: "BR",
			canadian: "CA",
			castellano: "ES",
			castilian: "ES",
			espana: "ES",
			la: "419",
			latam: "419",
			"latin american": "419",
			latino: "419",
			latinoamerica: "419",
			mexican: "MX",
			simplified: "Hans",
			traditional: "Hant",
			简体中文: "Hans",
			繁體中文: "Hant",
		}),
	]);

	/**
	 * The region `European` means for a language, as in `Spanish (- European)`,
	 * which tells Spain's Spanish from Latin America's.
	 */
	static readonly #european = new Map(
		Object.entries({
			es: "ES",
			fr: "FR",
			pt: "PT",
		}),
	);

	/**
	 * The two regions a language's tracks come in. A list that gives one of
	 * them by name and leaves its other track of that language plain means the
	 * other region with it: Crunchyroll pairs `Spanish` with
	 * `Spanish (Latin America)` for Spain's, Netflix pairs `Spanish` with
	 * `Spanish (European)` for Latin America's, and both pair `Portuguese` with
	 * a Brazilian one for Portugal's. French is left out: lists mix French
	 * from several sources, where a plain one is not the other region's.
	 */
	static readonly #variants = new Map(
		Object.entries({
			es: ["ES", "419"],
			pt: ["BR", "PT"],
		}),
	);

	/** Names English gives regional forms of a language, such as `Canadian French`; none for `French (Cocos Islands)`. */
	static readonly #dialects = new Intl.DisplayNames(["en"], {
		fallback: "none",
		languageDisplay: "dialect",
		type: "language",
	});

	/** Names English gives a language with its region in brackets, such as `French (Canada)`. */
	static readonly #standard = new Intl.DisplayNames(["en"], {
		fallback: "none",
		languageDisplay: "standard",
		type: "language",
	});

	readonly #text: string;

	constructor(text: string) {
		this.#text = text;
	}

	/** The region codes Intl knows, such as `BR`, which some labels give in brackets. */
	static readonly #regionCodes = new Set(Label.#places.values());

	/** Lowercased, without accents, with every run of other characters than letters as one space. */
	static #fold(text: string) {
		return text
			.normalize("NFD")
			.replaceAll(/\p{M}/gu, "")
			.toLowerCase()
			.replaceAll(/[^\p{L}\d]+/gu, " ")
			.trim();
	}

	/**
	 * Each code's English name, folded, mapped to the code. Retired region codes
	 * share names with current ones: those Intl replaces, such as `DD` with
	 * `DE`, are left out, and of the others, such as `SU` and `RU`, the first in
	 * alphabetical order is kept, which in every such pair is the current one.
	 */
	static #names(type: "language" | "region", codes: string[]) {
		const names = new Intl.DisplayNames(["en"], {
			fallback: "none",
			type,
		});

		const codesByName = new Map<string, string>();

		for (const code of codes.toSorted()) {
			const name = names.of(code);

			const retired =
				type === "region" && Intl.getCanonicalLocales(`und-${code}`)[0] !== `und-${code}`;

			if (!name || retired) {
				continue;
			}

			const folded = Label.#fold(name);

			if (!codesByName.has(folded)) {
				codesByName.set(folded, code);
			}
		}

		return codesByName;
	}

	/**
	 * The track's BCP 47 tag, such as `pt-BR`, or `und` when its language is
	 * not named.
	 *
	 * The label starts with the language's English name, or, where a provider
	 * cut its start off, names it among its notes, as in
	 * `CR ASS) Filipino – Filipino (PH) fil`. What follows the name, in whatever
	 * form, can name a region or script: `(- Português (Brasil))`,
	 * `(Spanish - [ToonsHub] (Latin America))`, `(- Español (LA))`,
	 * `(- Simplified)`, `– 简体中文`, or, after a native name, the code of a
	 * country the language is spoken in, as in `– Português (BR)`. The first one named is added as its subtag. Other
	 * notes, such as `(Forced)`, `[CR]` or a number, are not part of the tag.
	 */
	get language() {
		const text = this.#text.trim();

		/** The language's name: everything before a bracket, a dash or a number. */
		const name = /^[^([\-\d–]+/u.exec(text)?.[0] ?? "";
		let language = Label.#languages.get(Label.#fold(name));
		let words = Label.#fold(text.slice(name.length)).split(" ");

		if (!language) {
			const named = words.findIndex((word) => Label.#languages.has(word));
			language = Label.#languages.get(words[named] ?? "");
			words = words.slice(named + 1);
		}

		if (!language) {
			return "und";
		}

		for (const [index] of words.entries()) {
			// Longer names first, so `latin american` is not read as `latin`.
			for (const length of [3, 2, 1]) {
				const phrase = words.slice(index, index + length).join(" ");

				let place = Label.#places.get(phrase);

				if (phrase === "european") {
					place = Label.#european.get(language);
				}

				if (place) {
					return `${language}-${place}`;
				}
			}
		}

		// Only after a native name, as Crunchyroll's labels give it, and only for
		// a country the language is spoken in: its main language there, as for
		// `(FR)`, or a regional form of it, as for `(CA)` after French.
		// `(AI)` and `(CC)` are notes, not Anguilla and the Cocos Islands.
		const code = /–[^()]*\((?<code>[A-Z]{2})\)/u.exec(text)?.groups?.code;

		if (code === undefined || !Label.#regionCodes.has(code)) {
			return language;
		}

		const tag = `${language}-${code}`;
		const main = new Intl.Locale(`und-${code}`).maximize().language === language;
		const dialect = Label.#dialects.of(tag);
		const regional = dialect !== undefined && dialect !== Label.#standard.of(tag);

		if (main || regional) {
			return tag;
		}

		return language;
	}

	/**
	 * Each label's {@link Label.language}, read with the others a provider
	 * lists for the same video. A track left plain next to one of its
	 * language's two regions is the other region's; see {@link Label.#variants}.
	 * Only one plain track is read so: two plain ones, such as from different
	 * sources, may be either.
	 */
	static languages(labels: readonly string[]) {
		const tags = labels.map((label) => new Label(label).language);

		for (const [language, regions] of Label.#variants) {
			const plain = tags.filter((tag) => tag === language);
			const named = new Set(tags.filter((tag) => tag.startsWith(`${language}-`)));
			const [region] = [...named].map((tag) => tag.slice(language.length + 1));
			const other = regions.find((candidate) => candidate !== region);

			/** One plain track beside tracks that all name the same one of the two regions. */
			const paired =
				plain.length === 1 && named.size === 1 && region !== undefined && regions.includes(region);

			if (!paired || !other) {
				continue;
			}

			tags[tags.indexOf(language)] = `${language}-${other}`;
		}

		return tags;
	}
}
