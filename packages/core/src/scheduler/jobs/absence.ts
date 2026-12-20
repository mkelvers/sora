export class Absence {
	readonly #forMs: number | null;

	constructor(forMs: number | null) {
		this.#forMs = forMs;
	}

	recheckAfter(bounds: { min: number; max: number }): number {
		return Math.min(bounds.max, Math.max(bounds.min, (this.#forMs ?? Infinity) / 10));
	}
}
