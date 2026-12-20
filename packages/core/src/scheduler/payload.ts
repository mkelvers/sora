import { attempt } from "@sora/shared";
import type { Task, TaskList } from "graphile-worker";
import type { z } from "zod";

import { Causes } from "./causes";

export class InvalidPayloadError extends Error {
	override name = "InvalidPayloadError";
}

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

export const failWithoutRetry = (tasks: Record<string, Task>): TaskList =>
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
					// graphile-worker can't fail a running job for good, so its attempts are
					// used up instead.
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
