export class Runtime {
	readonly #minutes: number | null;

	constructor(minutes: number | null) {
		this.#minutes = minutes;
	}

	agrees(other: number | null, tolerance: number): boolean {
		const minutes = this.#minutes;

		if (!minutes || !other) {
			return true;
		}

		return Math.max(minutes, other) / Math.min(minutes, other) <= tolerance;
	}
}
