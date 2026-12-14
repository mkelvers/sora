import { PowerSupplies } from "./power-supplies";

/** A machine without a battery that calls `onRead` each time it is read, as a test's hook into the read. */
export class WatchedSupplies extends PowerSupplies {
	readonly #onRead: () => void;

	constructor(onRead: () => void) {
		super("/nonexistent");
		this.#onRead = onRead;
	}

	override read() {
		this.#onRead();

		return Promise.resolve(null);
	}
}
