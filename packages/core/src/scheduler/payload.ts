import { attempt } from "@sora/shared";
import type { Task, TaskList } from "graphile-worker";
import type { z } from "zod";

import { Causes } from "./causes";

/**
 * A job's payload does not match what its task expects. It fails the same
 * way on every attempt, so {@link failInvalid} fails the job for
 * good rather than letting graphile-worker retry it.
 */
export class InvalidPayloadError extends Error {
	override name = "InvalidPayloadError";
}

/** Reads a job's payload with `schema`, throwing {@link InvalidPayloadError} when it does not match. */
export const parseInput = <TSchema extends z.ZodType>(
	schema: TSchema,
	payload: Parameters<Task>[0],
): z.output<TSchema> => {
	const result = schema.safeParse(payload);

	if (!result.success) {
		const problems = result.error.issues.map(
			(issue) => `${issue.path.join(".") || "payload"}: ${issue.message}`,
		);

		throw new InvalidPayloadError(`Invalid payload: ${problems.join("; ")}`, {
			cause: result.error,
		});
	}

	return result.data;
};

/**
 * Fails a job for good on {@link InvalidPayloadError}, instead of retrying it 25 times.
 * graphile-worker can't do that to a running job, so this lowers `max_attempts` before
 * rethrowing.
 */
export const failInvalid = (tasks: Record<string, Task>): TaskList =>
	Object.fromEntries(
		Object.entries(tasks).map(([name, task]): [string, Task] => [
			name,
			async (payload, helpers) => {
				const { error } = await attempt(
					(async () => {
						await task(payload, helpers);
					})(),
				);

				if (!error) {
					return;
				}

				if (error instanceof InvalidPayloadError) {
					helpers.logger.warn(
						`Job ${helpers.job.id} (${name}) has a payload it can never run with, so it is not retried: ${JSON.stringify(payload)}`,
					);
					await helpers.query(
						`update graphile_worker._private_jobs
              set max_attempts = attempts
              where id = $1::bigint and locked_by = $2::text`,
						[helpers.job.id, helpers.job.locked_by],
					);
					throw error;
				}

				throw new Causes(error).described;
			},
		]),
	);
