import { expect, test } from "bun:test";

import { defined, minute } from "@sora/shared";
import { sql } from "drizzle-orm";

import { db } from "../database/client";
import { recurring } from "./recurring";

const [item] = recurring(["*/5 * * * * recurring-test"]);
const { jobKey, jobKeyMode } = defined(item).options;

class Ticks {
	#count = 0;

	// As graphile-worker's cron queues a job.
	async next() {
		const runAt = new Date(Date.parse("2001-01-01T00:00:00Z") + this.#count * 5 * minute);
		this.#count += 1;

		await db.execute(sql`
    select graphile_worker.add_job(
      identifier => 'recurring-test',
      run_at => ${runAt.toISOString()}::timestamptz,
      job_key => ${jobKey},
      job_key_mode => ${jobKeyMode}
    )
  `);
	}

	static async waiting() {
		const rows = await db.execute<{ runAt: string }>(sql`
    select to_char(run_at at time zone 'UTC', 'HH24:MI') as "runAt"
    from graphile_worker.jobs
    where task_identifier = 'recurring-test' and locked_at is null
  `);

		return rows.map(({ runAt }) => runAt);
	}
}

test("a recurring job still waiting is not queued again, and keeps its place", async () => {
	const ticks = new Ticks();
	await ticks.next();
	await ticks.next();
	await ticks.next();
	expect(await Ticks.waiting()).toEqual(["00:00"]);

	// While one runs, one more waits at most.
	await db.execute(sql`
    update graphile_worker._private_jobs set locked_at = now(), locked_by = 'recurring-test'
    where key = ${jobKey}
  `);
	await ticks.next();
	await ticks.next();
	expect(await Ticks.waiting()).toEqual(["00:15"]);
});
