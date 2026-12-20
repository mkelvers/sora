import { pgTable, text } from "drizzle-orm/pg-core";

import { timestamptz } from "./columns";

/**
 * When each scheduler pool last said it's alive. The jobs of a pool that stopped stay locked
 * until `pools.watch` releases them.
 */
export const pool = pgTable("scheduler_pool", {
	heartbeatAt: timestamptz("heartbeat_at").notNull(),
	/** graphile-worker's ID for the pool, such as `pool-8fbf68f75db1169558`, as jobs' `locked_by` names it. */
	poolId: text("pool_id").primaryKey(),
});
