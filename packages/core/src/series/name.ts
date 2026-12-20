import { defined } from "@sora/shared";

export class Name {
	/** A release qualifier a title ends with, such as `(TV)` or `(Web)`. */
	static readonly qualifier = /\s*\((?:TV|Web|ONA)\)$/iu;

	readonly #text: string;

	constructor(text: string) {
		this.#text = text;
	}

	get plain() {
		return this.#text.replace(/\s*\(TV\)$/iu, "");
	}

	get story() {
		/** Numbering a title ends with, such as `Part 1`, `Season 1`, or `1st Season`. */
		const numbering = /[\s:-]+(?:Season\s+\d+|\d+(?:st|nd|rd|th)\s+Season|Part\s+\d+)$/iu;

		let name = this.#text;

		for (let previous = ""; previous !== name;) {
			previous = name;
			name = name.replace(Name.qualifier, "").replace(numbering, "");
		}

		return name;
	}

	static #isWordCharacter(character: string) {
		return /[\p{L}\p{N}]/u.test(character);
	}

	without(prefix: string) {
		const wanted = [...prefix.toLowerCase()].filter((character) =>
			Name.#isWordCharacter(character),
		);

		const characters = [...this.#text];
		let index = 0;

		for (const expected of wanted) {
			while (index < characters.length && !Name.#isWordCharacter(defined(characters[index]))) {
				index += 1;
			}

			if (characters[index]?.toLowerCase() !== expected) {
				return null;
			}

			index += 1;
		}

		if (index < characters.length && Name.#isWordCharacter(defined(characters[index]))) {
			return null;
		}

		return characters
			.slice(index)
			.join("")
			.replace(/^[^\p{L}\p{N}]+/u, "");
	}
}
