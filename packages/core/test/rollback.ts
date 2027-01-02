import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";

import { minute } from "@sora/shared";

import { config } from "../src/config";

const database = new URL(config.databaseUrl);

// PostgreSQL itself refuses a write from any session of a test run, except in
// the transaction `connection.isolate` opens and never commits.
database.searchParams.set("options", "-c default_transaction_read_only=on");

config.databaseUrl = database.href;

// Loaded only now, because it connects to the URL it finds when it loads.
const { connection } = await import("../src/database/client");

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

// Each file runs inside one transaction, because `--isolate` loads this preload again for every
// file, and each test inside a savepoint. Both are rolled back, innermost first.
beforeAll(async () => {
	await savepoints.open();

	// Files use the same fixed IDs, so they take turns, in this run and across worktrees. The
	// transaction holds the lock, so it is let go however the file ends.
	const lockKey = 7_302_024_002;

	const [lock] = await connection.client<[{ free: boolean }]>`
		select pg_try_advisory_xact_lock(${lockKey}::bigint) as free
	`;

	if (!lock.free) {
		console.warn("Waiting for another integration test run to finish with the database…");
		await connection.client`select pg_advisory_xact_lock(${lockKey}::bigint)`;
	}
}, 10 * minute);

beforeEach(() => savepoints.open());

afterEach(() => savepoints.close());

afterAll(() => savepoints.close());
