import { createHash } from "node:crypto";

import type { Json } from "@sora/shared";

export class Query {
	readonly #text: string;

	constructor(text: string) {
		this.#text = text;
	}

	get name(): string {
		const name = /\b(?:query|mutation)\s+(?<name>\w+)/u.exec(this.#text)?.[1];

		if (!name) {
			throw new TypeError("AniList documents must be named operations");
		}

		return name;
	}

	key<TVariables>(variables: TVariables): string {
		// The query text is included, so editing an operation leaves its stored responses
		// behind.
		return createHash("sha256")
			.update(this.#text)
			.update("\0")
			.update(JSON.stringify(variables, Query.#sorted) ?? "null")
			.digest("hex");
	}

	static #sorted(_key: string, value: Json | undefined) {
		if (!(value instanceof Object) || Array.isArray(value)) {
			return value;
		}

		return Object.fromEntries(
			Object.entries(value).toSorted(([left], [right]) => left.localeCompare(right)),
		);
	}
}
