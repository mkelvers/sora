import { attempt, day, minute } from "@sora/shared";
import { inArray, lt, sql } from "drizzle-orm";
import { consoleLogFactory, Logger, run } from "graphile-worker";
import type { Runner, RunnerOptions, TaskList } from "graphile-worker";

import { db } from "../database/client";
import { pool } from "../database/schema/scheduler";

const logger = new Logger(consoleLogFactory).scope({
	label: "pools",
});

/** One of the pools a scheduler runs, as {@link pools.watch} sees it. */
interface Watched {
	concurrency: number;
	/** Its graphile-worker ID, `null` until it starts its first job. */
	id: string | null;
	/** When it last started a job, or was started, in `performance.now()` milliseconds. */
	lastStartedAt: number;
	/** What it is called in the log. */
	name: string;
	/** The IDs of the jobs it runs now. */
	running: Set<string>;
	tasks: string[];
}

/** The pools a scheduler runs, kept alive and watched; see {@link pools.watch}. */
export interface PoolWatch {
	/**
	 * Starts a graphile-worker pool, as `run` does, and watches it under
	 * `name`. Every pool of the scheduler starts through here.
	 */
	run: (
		name: string,
		options: RunnerOptions & {
			concurrency: number;
			taskList: TaskList;
		},
	) => Promise<Runner>;
	/** Rejects once a pool has stopped taking jobs; it never resolves. */
	stalled: Promise<never>;
	stop: () => Promise<void>;
}

export const pools = {
	/**
	 * Keeps the scheduler's graphile-worker pools marked alive in
	 * `scheduler_pool`, releases the jobs of pools that are not, and notices a
	 * pool of its own that stops taking jobs.
	 *
	 * A pool that stops without a graceful shutdown keeps the jobs it had
	 * locked for graphile-worker's four hours. That happens whenever a process
	 * dies, and in development each time `bun --watch` restarts the scheduler,
	 * which leaves layouts a viewer waits on locked by a pool that is gone.
	 *
	 * Every {@link heartbeatMs}, each scheduler marks its own pools alive, then
	 * releases the jobs locked more than the dead-pool cutoff ago by pools that
	 * have not been marked alive that long, whichever scheduler they belonged
	 * to. It does so once at start too, so a restart releases what the process
	 * it replaces left locked.
	 *
	 * A pool can also stay alive and quietly stop asking for jobs: on
	 * 2026-11-28 the main pool's workers all finished a job at once and never
	 * asked for another, with nothing logged, while its cron went on queueing
	 * jobs for hours. So each heartbeat also looks at every pool with a free
	 * slot that has started no job for {@link stallAfterMs}; if a job it runs
	 * has been free to take for that long, {@link PoolWatch.stalled} rejects,
	 * and the scheduler exits to be started again. graphile-worker's own
	 * errors and shutdowns, which it logs only when debugging, are logged too.
	 */
	watch(): PoolWatch {
		/** How often a scheduler says its pools are alive, and looks for dead ones. */
		const heartbeatMs = 30_000;

		/**
		 * How long a pool with a free slot may start no job while one of its jobs
		 * is free to take. Far longer than graphile-worker's polling, so a pool
		 * between jobs is never taken for stalled.
		 */
		const stallAfterMs = 10 * minute;

		const ours: Watched[] = [];
		const { promise: stalled, reject: stall } = Promise.withResolvers<never>();

		let running = Promise.resolve();

		/** Rejects {@link stalled} when `watched` has a free slot and has left a job waiting. */
		const look = async (watched: Watched, now: Date) => {
			const isQuiet =
				watched.running.size < watched.concurrency &&
				performance.now() - watched.lastStartedAt > stallAfterMs;

			if (!isQuiet) {
				return;
			}

			const cutoff = new Date(now.getTime() - stallAfterMs);

			// A job in a named queue waits while another job of that queue runs.
			const [waiting] = await db.execute<{
				id: string;
				task: string;
			}>(sql`
    select jobs.id, jobs.task_identifier as "task"
    from graphile_worker.jobs
    where jobs.task_identifier in (${sql.join(
			watched.tasks.map((task) => sql`${task}`),
			sql`, `,
		)})
      and jobs.locked_at is null
      and jobs.attempts < jobs.max_attempts
      and jobs.run_at < ${cutoff.toISOString()}::timestamptz
      and (
        jobs.queue_name is null
        or not exists (
          select 1 from graphile_worker._private_job_queues as queues
          where queues.queue_name = jobs.queue_name
            and queues.locked_at is not null
        )
      )
    order by jobs.run_at
    limit 1
  `);

			if (!waiting) {
				return;
			}

			const failure = `The ${watched.name} pool has started no job for ${stallAfterMs / minute} minutes, though ${waiting.task} job ${waiting.id} has been free to take that long`;

			logger.error(`${failure}; stopping the scheduler`);
			stall(new Error(failure));
		};

		const beat = async () => {
			const now = new Date();
			const ids = ours.flatMap((watched) => watched.id ?? []);

			if (ids.length > 0) {
				await db
					.insert(pool)
					.values(
						ids.map((id) => ({
							heartbeatAt: now,
							poolId: id,
						})),
					)
					.onConflictDoUpdate({
						set: {
							heartbeatAt: now,
						},
						target: pool.poolId,
					});
			}

			/**
			 * How long a pool may go without a heartbeat before its locked jobs are
			 * released. Several heartbeats, so a busy event loop is not taken for death.
			 */
			const deadAfterMs = 2 * minute;

			// Releases the jobs and queues locked more than `deadAfterMs` before now by
			// pools no heartbeat has marked alive since then.
			const cutoff = new Date(now.getTime() - deadAfterMs);

			const dead = await db.execute<{
				poolId: string;
			}>(sql`
    select distinct jobs.locked_by as "poolId"
    from graphile_worker.jobs
    where jobs.locked_by is not null
      and jobs.locked_at < ${cutoff.toISOString()}::timestamptz
      and not exists (
        select 1 from ${pool}
        where ${pool.poolId} = jobs.locked_by
          and ${pool.heartbeatAt} >= ${cutoff.toISOString()}::timestamptz
      )
  `);

			const deadIds = [...dead].map((row) => row.poolId);

			if (deadIds.length > 0) {
				await db.execute(
					sql`select graphile_worker.force_unlock_workers(array[${sql.join(
						deadIds.map((id) => sql`${id}`),
						sql`, `,
					)}]::text[])`,
				);
				logger.info(
					`Released the jobs of ${deadIds.length} pools that stopped: ${deadIds.join(", ")}`,
				);
			}

			await db.delete(pool).where(lt(pool.heartbeatAt, new Date(now.getTime() - day)));

			await Promise.all(ours.map((watched) => look(watched, now)));
		};

		const beatAfter = async (previous: Promise<void>) => {
			await previous;
			const { error } = await attempt(beat());

			if (error) {
				let reason = error.message;

				if (error.cause instanceof Error) {
					reason = error.cause.message;
				}

				logger.warn(`Could not mark scheduler pools alive: ${reason}`);
			}
		};

		const tick = () => {
			running = beatAfter(running);
		};

		const timer = setInterval(tick, heartbeatMs);
		tick();

		return {
			run: async (name, options) => {
				const watched: Watched = {
					concurrency: options.concurrency,
					id: null,
					lastStartedAt: performance.now(),
					name,
					running: new Set(),
					tasks: Object.keys(options.taskList),
				};

				ours.push(watched);

				const runner = await run(options);

				// The pool's ID is known only from the jobs it locks.
				runner.events.on("job:start", ({ job }) => {
					watched.running.add(job.id);
					watched.lastStartedAt = performance.now();

					if (job.locked_by && watched.id === null) {
						watched.id = job.locked_by;
						tick();
					}
				});
				runner.events.on("job:complete", ({ job }) => {
					watched.running.delete(job.id);
				});
				runner.events.on("pool:gracefulShutdown", ({ message }) => {
					logger.info(`The ${name} pool shuts down: ${message}`);
				});
				runner.events.on("pool:fatalError", ({ action, error }) => {
					logger.error(`The ${name} pool failed to ${action}: ${String(error)}`);
				});
				runner.events.on("pool:listen:error", ({ error }) => {
					logger.warn(`The ${name} pool lost its LISTEN connection: ${String(error)}`);
				});
				runner.events.on("worker:getJob:error", ({ error }) => {
					logger.warn(`The ${name} pool could not ask for a job: ${String(error)}`);
				});
				runner.events.on("worker:fatalError", ({ error }) => {
					logger.error(`A worker of the ${name} pool failed: ${String(error)}`);
				});

				return runner;
			},
			stalled,
			stop: async () => {
				clearInterval(timer);
				await running;

				const ids = ours.flatMap((watched) => watched.id ?? []);

				if (ids.length > 0) {
					await db.delete(pool).where(inArray(pool.poolId, ids));
				}
			},
		};
	},
};
