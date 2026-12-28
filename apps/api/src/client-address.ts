import { getConnInfo } from "@hono/bun";
import { isWebKey } from "@sora/core/playback";
import { attempt } from "@sora/shared";
import { createMiddleware } from "hono/factory";

import type { V1Env } from "./errors";

export const clientAddress = createMiddleware<V1Env>(async (c, proceed) => {
	if (!isWebKey(c.req.header("X-Sora-Client-Key"))) {
		const { data: address } = attempt(() => getConnInfo(c).remote.address, TypeError);
		const headers = new Headers(c.req.raw.headers);
		// Only the web app may set this, or callers could forge the address sign-in limits
		// count.
		headers.delete("X-Forwarded-For");

		if (address) {
			headers.set("X-Forwarded-For", address);
		}

		c.req.raw = new Request(c.req.raw, {
			headers,
		});
	}

	await proceed();
});
