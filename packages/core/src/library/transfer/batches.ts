export class Batches<T> {
	/** Rows written by one statement. */
	static readonly #size = 1000;

	readonly #items: readonly T[];

	constructor(items: readonly T[]) {
		this.#items = items;
	}

	get all(): T[][] {
		return Array.from({ length: Math.ceil(this.#items.length / Batches.#size) }, (_, index) =>
			this.#items.slice(index * Batches.#size, (index + 1) * Batches.#size),
		);
	}
}
