import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Task } from "graphile-worker";

import { aniListPriority, viewerWaitingPriority } from "../anilist/client";

export class JobPriority {
	readonly #priority: SQL;

	constructor(priority: SQL) {
		this.#priority = priority;
	}

	static kept(jobKey: string | SQL, priority: number): JobPriority {
		// Replacing a job resets its priority.
		return new JobPriority(sql`least(
    ${priority}::int,
    coalesce(
      (select jobs.priority from graphile_worker.jobs where jobs.key = ${jobKey} and jobs.locked_at is null),
      ${priority}::int
    )
  )`);
	}

	static applyTo(tasks: Record<string, Task>): Record<string, Task> {
		return Object.fromEntries(
			Object.entries(tasks).map(([name, task]): [string, Task] => [
				name,
				(payload, helpers) =>
					aniListPriority.run(helpers.job.priority, async () => await task(payload, helpers)),
			]),
		);
	}

	get sql(): SQL {
		return this.#priority;
	}

	task(task: string, waitedOn: string): SQL {
		// A job raised for a viewer moves to the workers kept free for them.
		return sql`case when ${this.#priority} <= ${viewerWaitingPriority}::int then ${waitedOn} else ${task} end`;
	}
}
