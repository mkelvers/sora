import { db } from "@sora/core/database";
import { scheduler } from "@sora/core/scheduler";

const { promise } = await scheduler.start();

await promise;

await db.$client.close();
