import type { IDatabaseConnection } from "@pgtyped/runtime";
import { attempt, sequence } from "@sora/shared";
import { SQL } from "bun";
import type { ReservedSQL, TransactionSQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate as applyMigrations } from "drizzle-orm/bun-sql/migrator";
import { runMigrations } from "graphile-worker";

import { config } from "../config";
import { readMigrationHistory, skippedMigrations } from "./migration-history";
import { definedColumns, fileQueries, missingSchema } from "./schema-check";
import type { FileQuery } from "./schema-check";
import * as auth from "./schema/auth";
import * as catalog from "./schema/catalog";
import * as library from "./schema/library";
import * as playback from "./schema/playback";
import * as scheduler from "./schema/scheduler";
import * as series from "./schema/series";

/**
 * The connection pool behind {@link db}. While a test holds a transaction
 * open, every query joins it, and a transaction the code opens itself
 * becomes a savepoint, so nothing the test writes is committed.
 */
class Connection {
	static readonly #rollback = new Error("Rolled back on purpose.");

	/**
	 * Prepared statements stay unnamed. A named one is kept on its connection
	 * for every distinct query text, and a list or bulk insert has a text per
	 * length: after a day the scheduler's ten connections each held about
	 * 200 MB of them, on a homelab with 5 GB.
	 */
	readonly #pool = new SQL(config.databaseUrl, {
		prepare: false,
	});
	#held: TransactionSQL | undefined;
	/** The last savepoint opened in the held transaction; the next waits for it, since one connection runs one at a time. */
	#savepoint: Promise<unknown> = Promise.resolve();

	/** The SQL client every query goes through. */
	readonly client = new Proxy(this.#pool, {
		apply: (_target, _self, args: Parameters<SQL>) => this.#current()(...args),
		get: (_target, key) => this.#member(key),
	});

	/**
	 * Opens a transaction that every query joins, or a savepoint when one is
	 * already open, and returns the function that rolls it back. For tests.
	 */
	async isolate(): Promise<() => Promise<void>> {
		const outer = this.#held;
		const opened = Promise.withResolvers<undefined>();
		const finished = Promise.withResolvers<undefined>();

		const hold = async (transaction: TransactionSQL) => {
			this.#held = transaction;
			opened.resolve(undefined);
			await finished.promise;
			throw Connection.#rollback;
		};

		const done = attempt(this.#open(outer, hold));

		const failed = await Promise.race([opened.promise, done]);

		if (failed) {
			throw failed.error;
		}

		return async () => {
			finished.resolve(undefined);
			const { error } = await done;
			this.#held = outer;

			if (error !== Connection.#rollback) {
				throw error;
			}
		};
	}

	/**
	 * Opens a savepoint in `outer`, or a transaction when there is none,
	 * directly rather than through `client`, so the code's own savepoints
	 * never wait on it.
	 */
	async #open(
		outer: TransactionSQL | undefined,
		hold: (transaction: TransactionSQL) => Promise<never>,
	) {
		if (outer) {
			return await outer.savepoint(hold);
		}

		return await this.#pool.begin(hold);
	}

	#current(): SQL {
		return this.#held ?? this.#pool;
	}

	/**
	 * The client members drizzle and the migrator use. Queries go to the held
	 * transaction, where `begin` opens a savepoint; the pool itself is only
	 * reserved and closed. Any other member is undefined, so a new caller
	 * fails loudly instead of bypassing the held transaction.
	 */
	#member(key: string | symbol) {
		const current = this.#current();

		if (key === "begin" && this.#held) {
			const held = this.#held;

			return async <TResult>(run: SQL.SavepointContextCallback<TResult>) => {
				const next = this.#savepoint.then(async () => await held.savepoint(run));
				this.#savepoint = attempt(next);

				return await next;
			};
		}

		if (key === "begin") {
			return current.begin.bind(current);
		}

		if (key === "unsafe") {
			return current.unsafe.bind(current);
		}

		if (key === "reserve") {
			return this.#pool.reserve.bind(this.#pool);
		}

		if (key === "close") {
			return this.#pool.close.bind(this.#pool);
		}
	}
}

export const connection = new Connection();

/**
 * The process-wide database connection.
 *
 * Persistence code imports this directly; it is never passed through
 * parameters or constructors.
 */
export const db = drizzle({
	client: connection.client,
	schema: {
		...auth,
		...catalog,
		...library,
		...playback,
		...scheduler,
		...series,
	},
});

/**
 * The connection the queries pgTyped generates from `.sql` files run on, as
 * `franchiseRelations.run(params, sqlConnection)`; see `sql-codegen.ts`. Like
 * every other query, it joins a test's held transaction.
 */
export const sqlConnection: IDatabaseConnection = {
	query: async (text, bindings) => {
		const rows: unknown[] & SQL.ResultMetadata = await db.$client.unsafe(text, bindings);

		return {
			rowCount: rows.count,
			rows,
		};
	},
};

/**
 * The queries among `queries` the database refuses, each as `file (name):
 * reason`: one naming a table or column it lacks, or one that no longer
 * type-checks against it. Each is prepared and dropped, never run.
 */
export const brokenQueries = async (session: ReservedSQL, queries: readonly FileQuery[]) => {
	const reasons = await sequence.all(queries, async ({ file, name, text }) => {
		const { error } = await attempt(session.unsafe(`prepare sql_file_check as ${text}`));

		if (error) {
			return [`${file} (${name}): ${error.message}`];
		}

		await session.unsafe("deallocate sql_file_check");

		return [];
	});

	return reasons.flat();
};

/** The advisory lock replicas hold, one at a time, while they migrate. */
export const migrationLockKey = 7_302_024_001;

/**
 * Applies pending migrations from `packages/core/drizzle`, then
 * graphile-worker's own.
 *
 * Call once at process startup, before serving requests. Replicas starting
 * together take turns: each holds a PostgreSQL advisory lock while it
 * migrates, so a later one finds nothing left to apply.
 *
 * Refuses to migrate when drizzle would skip a migration without saying so
 * (see {@link skippedMigrations}), and fails after migrating when the
 * database still lacks a table or column the code defines (see
 * {@link missingSchema}), or refuses a query of a `.sql` file (see
 * {@link fileQueries}), naming each one; the database-migrations skill says how to repair the
 * database.
 */
export const migrate = async () => {
	const schemaModules = [auth, catalog, library, playback, scheduler, series];

	const lock = await db.$client.reserve();

	const migrated = await attempt(
		(async () => {
			await lock`select pg_advisory_lock(${migrationLockKey}::bigint)`;
			const migrationsFolder = new URL("../../drizzle", import.meta.url).pathname;

			const [{ exists }] = await lock<[{ exists: boolean }]>`
        select to_regclass('drizzle.__drizzle_migrations') is not null as exists
      `;

			let recorded: {
				created_at: string;
				hash: string;
			}[] = [];

			if (exists) {
				recorded = await lock<
					{
						created_at: string;
						hash: string;
					}[]
				>`
            select created_at, hash from drizzle.__drizzle_migrations
          `;
			}

			const files = readMigrationHistory(migrationsFolder);

			const skipped = skippedMigrations(
				files,
				recorded.map(({ created_at, hash }) => ({
					createdAt: Number(created_at),
					hash,
				})),
			);

			if (skipped.length > 0) {
				throw new Error(
					`The database's migration history does not match packages/core/drizzle, so drizzle would skip migrations without saying so. Repair it as the database-migrations skill (.agents/skills/database-migrations) says:\n${skipped.map((reason) => `- ${reason}`).join("\n")}`,
				);
			}

			await applyMigrations(db, {
				migrationsFolder,
			});
			// The catalog enqueues scheduler jobs with SQL, so graphile-worker's schema
			// must exist before any request, not only once a scheduler has started.
			await runMigrations({
				connectionString: config.databaseUrl,
			});

			const live = await lock<
				{
					column: string;
					schema: string;
					table: string;
				}[]
			>`
        select table_schema as schema, table_name as table, column_name as column
        from information_schema.columns
      `;

			const missing = missingSchema(definedColumns(schemaModules), live);

			if (missing.length > 0) {
				const known = new Set(files.map(({ when }) => when));

				const foreign = recorded
					.map(({ created_at }) => Number(created_at))
					.filter((createdAt) => !known.has(createdAt))
					.toSorted((first, second) => first - second)
					.map((createdAt) => `${createdAt} (${new Date(createdAt).toISOString()})`);

				throw new Error(
					`The database lacks tables or columns this checkout's schema defines, so queries would fail. A migration from another branch or a dropped draft usually changed them. Repair it as the database-migrations skill (.agents/skills/database-migrations) says.\nMissing:\n${missing.map((name) => `- ${name}`).join("\n")}\nRecorded migrations with no file in this checkout (newest last):\n${foreign.map((name) => `- ${name}`).join("\n") || "- none"}`,
				);
			}

			const broken = await brokenQueries(lock, await fileQueries());

			if (broken.length > 0) {
				throw new Error(
					`The database refuses queries of this checkout's .sql files, so they would fail when they run. Either the query is wrong, or the database differs from this checkout's migrations; then repair it as the database-migrations skill (.agents/skills/database-migrations) says.\n${broken.map((reason) => `- ${reason}`).join("\n")}`,
				);
			}
		})(),
	);

	// Releasing the connection ends the session, which drops the lock even when unlocking failed.
	await attempt(lock`select pg_advisory_unlock(${migrationLockKey}::bigint)`);
	lock.release();

	if (migrated.error) {
		throw migrated.error;
	}
};
