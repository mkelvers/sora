import { createHash } from "node:crypto";

export class Secret {
	readonly #value: string;

	constructor(value: string) {
		this.#value = value;
	}

	get key() {
		const hash = createHash("sha256");

		return hash.update(`sora stream token\0${this.#value}`).digest();
	}
}
