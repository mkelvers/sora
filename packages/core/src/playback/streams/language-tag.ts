import { attempt } from "@sora/shared";

/** A BCP 47 language tag, such as `es-419`. */
export class LanguageTag {
	static readonly #dialectNames = new Intl.DisplayNames(["en"], {
		type: "language",
	});

	static readonly #standardNames = new Intl.DisplayNames(["en"], {
		languageDisplay: "standard",
		type: "language",
	});

	readonly #tag: string;

	/** Whether two subtags are both named and differ. */
	static #differ(left: string | undefined, right: string | undefined) {
		return left !== undefined && right !== undefined && left !== right;
	}

	constructor(tag: string) {
		this.#tag = tag;
	}

	/** The tag's subtags, or `null` for `und` or a malformed tag, neither of which names a language. */
	get #locale() {
		if (this.#tag === "und") {
			return null;
		}

		return attempt(() => new Intl.Locale(this.#tag), RangeError).data ?? null;
	}

	/**
	 * The tag without the region its language implies: `pt-BR` is `pt` and
	 * `zh-Hant-TW` is `zh-Hant`, while `es-419` and `pt-PT` stay as they are.
	 * One language then has one tag, however a provider labels it.
	 */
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

	/**
	 * The language's English name, such as `Latin American Spanish` for
	 * `es-419`, without a region the language implies, so `pt-BR` and `pt` are
	 * both `Portuguese`; `null` for a tag that names no language.
	 */
	get name() {
		return this.#nameOf(this.simplest, LanguageTag.#dialectNames);
	}

	/**
	 * The language's name in a menu that also lists `tags`, language first, as
	 * in `Spanish (Latin America)`. A region the language implies is named only
	 * when another tag of the language differs, to tell them apart: `de-DE`
	 * alone is `German`, but beside `es`, `es-ES` is `Spanish (Spain)`.
	 * `null` for a tag that names no language.
	 */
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

	/**
	 * Whether `other` is the same language: the same language subtag, and no
	 * region or script that both name and that differs. A tag without a region
	 * says nothing about one, so `es` is both `es-419` and `es-ES`, but those
	 * two differ. An undetermined or malformed tag is no language.
	 */
	is(other: string) {
		const own = this.#locale;
		const theirs = new LanguageTag(other).#locale;

		if (!own || !theirs) {
			return false;
		}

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
