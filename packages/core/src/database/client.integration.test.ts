import { afterAll, describe, expect, test } from "bun:test";

import { SQL } from "bun";
import { sql } from "drizzle-orm";

import { config } from "../config";
import { brokenQueries, db, migrate, migrationLockKey } from "./client";
import { fileQueries } from "./schema-check";

describe("database migrations", () => {
	const other = new SQL(config.databaseUrl);

	afterAll(async () => {
		await other.close();
	});

	test("migrating waits while another replica holds the lock", async () => {
		const holder = await other.reserve();
		await holder`select pg_advisory_lock(${migrationLockKey}::bigint)`;

		let finished = false;

		const migrating = (async () => {
			await migrate();
			finished = true;
		})();

		await Bun.sleep(500);
		expect(finished).toBe(false);

		await holder`select pg_advisory_unlock(${migrationLockKey}::bigint)`;
		holder.release();
		await migrating;
		expect(finished).toBe(true);
	});

	test("migrating twice at once leaves the database migrated", async () => {
		await Promise.all([migrate(), migrate()]);
	});

	test("every .sql query fits the database, and one naming a missing column does not", async () => {
		const session = await other.reserve();

		const broken = await brokenQueries(session, [
			...(await fileQueries()),
			{
				file: "series/sql/broken.sql",
				name: "Broken",
				text: "select no_such_column from series where id = $1",
			},
		]);

		session.release();

		expect(broken).toEqual([
			'series/sql/broken.sql (Broken): column "no_such_column" does not exist',
		]);
	});
});

describe("a test run", () => {
	test("cannot write outside its own transaction", async () => {
		const session = await db.$client.reserve();

		try {
			// Matches no row, so it would change nothing even if it were allowed.
			await expect(session`delete from series where false`).rejects.toThrow(
				"cannot execute DELETE in a read-only transaction",
			);
		} finally {
			session.release();
		}

		await db.$client.unsafe("delete from series where false");
	});

	test("keeps other runs waiting while its file runs", async () => {
		const [held] = await db.execute<{ locks: number }>(sql`
			select count(*)::int as locks
			from pg_locks
			where locktype = 'advisory' and granted and pid = pg_backend_pid()
		`);

		expect(held?.locks).toBe(1);
	});
});
