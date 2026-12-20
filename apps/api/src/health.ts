import type { FailingJobs } from "@sora/core/models/scheduler";
import { statusReport } from "@sora/core/playback";
import type { ProviderHealth } from "@sora/core/playback";
import { getFailingJobs } from "@sora/core/scheduler/failures";
import { attempt } from "@sora/shared";
import { Hono } from "hono";

/**
 * Always 200 while the process serves: failing providers or jobs must not take the API out of rotation.
 * Only signed-in accounts see provider and job details, without error messages, which can quote upstream URLs.
 */
export const health = ({
	failingJobs = getFailingJobs,
	providers = statusReport,
	signedIn = () => Promise.resolve(false),
}: {
	failingJobs?: () => Promise<FailingJobs[]>;
	providers?: () => Promise<ProviderHealth[]>;
	signedIn?: (headers: Headers) => Promise<boolean>;
} = {}) =>
	new Hono().get("/", async (c) => {
		if (!(await signedIn(c.req.raw.headers))) {
			return c.json({
				status: "ok",
			});
		}

		const [states, jobs] = await Promise.all([attempt(providers()), attempt(failingJobs())]);

		if (states.error) {
			console.warn(`Could not read provider health: ${states.error.message}`);
		}

		if (jobs.error) {
			console.warn(`Could not read failing scheduler jobs: ${jobs.error.message}`);
		}

		return c.json({
			failing_jobs: jobs.data,
			providers: states.data?.map(({ last_error: _lastError, ...provider }) => provider) ?? null,
			status: "ok",
		});
	});
