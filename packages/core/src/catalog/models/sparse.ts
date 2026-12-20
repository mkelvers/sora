export class Sparse<T> {
	readonly #values: readonly (T | null)[] | null | undefined;

	constructor(values: readonly (T | null)[] | null | undefined) {
		this.#values = values;
	}

	get present(): T[] {
		if (this.#values) {
			return this.#values.filter((value): value is T => value !== null);
		}

		return [];
	}
}
