import { attempt } from "@sora/shared";

export class LanguageTag {
	static readonly #dialectNames = new Intl.DisplayNames(["en"], {
		type: "language",
	});

	static readonly #standardNames = new Intl.DisplayNames(["en"], {
		languageDisplay: "standard",
		type: "language",
	});

	readonly #tag: string;

	static #differ(left: string | undefined, right: string | undefined) {
		return left !== undefined && right !== undefined && left !== right;
	}

	constructor(tag: string) {
		this.#tag = tag;
	}

	get #locale() {
		if (this.#tag === "und") {
			return null;
		}

		return attempt(() => new Intl.Locale(this.#tag), RangeError).data ?? null;
	}

	get simplest() {
		const locale = this.#locale;

		if (!locale?.region) {
			return this.#tag;
		}

		const unplaced = [locale.language, locale.script]
			.filter((part) => part !== undefined)
			.join("-");

		const implied = new Intl.Locale(unplaced).maximize().region;

		if (implied !== locale.region) {
			return this.#tag;
		}

		return unplaced;
	}

	get name() {
		return this.#nameOf(this.simplest, LanguageTag.#dialectNames);
	}

	nameAmong(tags: readonly string[]) {
		const own = this.#locale;

		const told = tags.some(
			(other) => other !== this.#tag && new LanguageTag(other).#locale?.language === own?.language,
		);

		let tag = this.simplest;

		if (told) {
			tag = this.#tag;
		}

		return this.#nameOf(tag, LanguageTag.#standardNames);
	}

	is(other: string) {
		const own = this.#locale;
		const theirs = new LanguageTag(other).#locale;

		if (!own || !theirs) {
			return false;
		}

		// A tag without a region says nothing about it, so `es` matches both `es-419` and
		// `es-ES`.
		return (
			own.language === theirs.language &&
			!LanguageTag.#differ(own.script, theirs.script) &&
			!LanguageTag.#differ(own.region, theirs.region)
		);
	}

	#nameOf(tag: string, names: Intl.DisplayNames) {
		if (!this.#locale) {
			return null;
		}

		const { data, error } = attempt(() => names.of(tag), RangeError);

		if (error) {
			return null;
		}

		if (data && data !== tag) {
			return data;
		}

		return null;
	}
}
