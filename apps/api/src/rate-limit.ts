import { formatRetryAfter } from "@sora/shared";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

import { sendProblem } from "./errors";
import type { V1Env } from "./errors";

interface RateLimitOptions {
	limit: number;
	windowMs: number;
	/** Who a request counts against; the signed-in account when left out. */
	key?: (c: Context<V1Env>) => string | Promise<string>;
}

/** Counts per limiter and per API instance, in fixed windows. Without a `key`, use it after `signedIn`. */
export const rateLimit = ({ limit, windowMs, key }: RateLimitOptions) => {
	/** The most counters one limiter keeps before it sweeps the expired ones. */
	const sweepAbove = 10_000;

	const windows = new Map<
		string,
		{
			count: number;
			resetAt: number;
		}
	>();

	return createMiddleware<V1Env>(async (c: Context<V1Env>, proceed) => {
		const now = Date.now();

		if (windows.size > sweepAbove) {
			for (const [counted, window] of windows) {
				if (window.resetAt <= now) {
					windows.delete(counted);
				}
			}
		}

		let counted = c.get("accountId");

		if (key) {
			counted = await key(c);
		}

		let window = windows.get(counted);

		if (!window || window.resetAt <= now) {
			window = {
				count: 0,
				resetAt: now + windowMs,
			};
			windows.set(counted, window);
		}

		window.count += 1;

		if (window.count > limit) {
			const response = sendProblem(
				c,
				429,
				"TOO_MANY_REQUESTS",
				"Too many requests; try again shortly",
			);

			response.headers.set("Retry-After", formatRetryAfter(window.resetAt - now));

			return response;
		}

		await proceed();
	});
};
