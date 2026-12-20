import { isWebKey } from "@sora/core/playback";
import { attempt } from "@sora/shared";
import { getConnInfo } from "hono/bun";
import { createMiddleware } from "hono/factory";

import type { V1Env } from "./errors";

/** Stops direct API callers from forging the address sign-in limits count; only the web app may set it. */
export const clientAddress = createMiddleware<V1Env>(async (c, proceed) => {
	if (!isWebKey(c.req.header("X-Sora-Client-Key"))) {
		const { data: address } = attempt(() => getConnInfo(c).remote.address, TypeError);
		const headers = new Headers(c.req.raw.headers);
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
