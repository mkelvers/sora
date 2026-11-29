/**
 * Runs the background scheduler, which follows every airing anime and stores
 * each new episode once a provider carries it.
 *
 * Start it after `bun run db:migrate` in `packages/core`; several instances
 * may run at once. It stops cleanly on SIGINT and SIGTERM, and exits with an
 * error when one of its pools stops taking jobs, to be started again.
 */
import { db } from "@sora/core/database";
import { scheduler } from "@sora/core/scheduler";

const { promise } = await scheduler.start();

await promise;

await db.$client.close();
