import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";

import { connection } from "../src/database/client";

// Database tests run on the development database and leave nothing in it:
// each file runs inside one transaction and each test inside a savepoint,
// and both are rolled back, innermost first.
class Savepoints {
	readonly #opened: Promise<() => Promise<void>>[] = [];

	async open() {
		// Kept before it has opened: Bun runs the closing hook even when the opening one failed or
		// timed out, and it must not close the transaction around this one instead.
		const opening = connection.isolate();
		this.#opened.push(opening);
		await opening;
	}

	async close() {
		const rollBack = await this.#opened.pop();
		await rollBack?.();
	}
}

const savepoints = new Savepoints();

beforeAll(() => savepoints.open());

beforeEach(() => savepoints.open());

afterEach(() => savepoints.close());

afterAll(() => savepoints.close());
