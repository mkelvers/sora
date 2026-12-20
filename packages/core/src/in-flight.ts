export class InFlight<TKey, TValue> {
	readonly #running = new Map<TKey, Promise<TValue>>();

	has(key: TKey): boolean {
		return this.#running.has(key);
	}

	run(key: TKey, start: () => Promise<TValue>): Promise<TValue> {
		const running = this.#running.get(key);

		if (running) {
			return running;
		}

		const started = start().finally(() => this.#running.delete(key));
		this.#running.set(key, started);

		return started;
	}
}
