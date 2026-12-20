import { defined } from "@sora/shared";

import { Stem } from "./stem";

/** One word of a line, as its stem and how much it counts for. */
export interface Token {
	stem: Stem;
	weight: number;
}

export class Line {
	static readonly #stopWords = new Set(
		`a an the and or but so if of to in on at by for with from as is are was were be been am do does did
	i you he she it we they me him her us them my your his its our their this that these those there
	oh well just not no yes yeah hey what who how why when where which will would can could shall should
	have has had get got go going gonna then than too very really all some any`.split(/\s+/u),
	);

	readonly tokens: Token[];

	constructor(text: string) {
		const spokenText = text
			.toLowerCase()
			.replaceAll(/<[^>]*>|\{\\[^}]*\}|\[[^\]]*\]|\([^)]*\)|♪[^♪]*♪?/gu, " ")
			.replaceAll(/[’‘]/gu, "'");

		this.tokens = (spokenText.match(/[a-z0-9]+(?:'[a-z]+)*/gu) ?? []).map((word) => {
			const bare = word
				.replace(/'(?:s|d|ll|re|ve|m)$/u, "")
				.replace(/n't$/u, "nt")
				.replaceAll("'", "");

			let weight = 1;

			if (Line.#stopWords.has(bare)) {
				weight = 0.25;
			}

			return {
				stem: new Stem(bare),
				weight,
			};
		});
	}

	get weight() {
		return this.tokens.reduce((sum, token) => sum + token.weight, 0);
	}

	shared(other: Token[]) {
		const free = other.map(() => true);
		let shared = 0;

		for (const token of this.tokens) {
			const match = other.findIndex((each, index) => free[index] && token.stem.same(each.stem));

			if (match !== -1) {
				free[match] = false;
				shared += Math.min(token.weight, defined(other[match]).weight);
			}
		}

		return shared;
	}

	dice(other: Token[]) {
		const shared = this.shared(other);
		const otherWeight = other.reduce((sum, token) => sum + token.weight, 0);

		return (2 * shared) / (this.weight + otherWeight || 1);
	}

	has(token: Token) {
		return this.tokens.some((other) => other.stem.same(token.stem));
	}
}
