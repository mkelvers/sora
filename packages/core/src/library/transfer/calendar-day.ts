export class CalendarDay {
	readonly #year: number | null | undefined;
	readonly #month: number | null | undefined;
	readonly #day: number | null | undefined;

	constructor(year?: number | null, month?: number | null, day?: number | null) {
		this.#year = year;
		this.#month = month;
		this.#day = day;
	}

	get date(): Date | null {
		if (this.#year) {
			return new Date(Date.UTC(this.#year, (this.#month || 1) - 1, this.#day || 1));
		}

		return null;
	}
}
