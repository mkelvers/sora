import { auth } from "@sora/core/auth";
import { db } from "@sora/core/database";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";

import { onFailure, sendProblem } from "./errors";
import { health } from "./health";
import { v1 } from "./v1";

const server = Bun.serve({
	fetch: new Hono()
		.use(
			secureHeaders({
				contentSecurityPolicy: {
					defaultSrc: ["'none'"],
					frameAncestors: ["'none'"],
				},
				// Players on other origins load streams and subtitles directly.
				crossOriginResourcePolicy: false,
			}),
		)
		.get("/live", (c) => c.json({ status: "ok" }))
		.route("/v1", v1)
		.route(
			"/health",
			health({
				signedIn: async (headers) => {
					const session = await auth.api.getSession({
						headers,
					});

					return session !== null;
				},
			}),
		)
		.notFound((c) =>
			sendProblem(c, 404, "NOT_FOUND", `No endpoint matches ${c.req.method} ${c.req.path}`),
		)
		.onError(onFailure).fetch,
	hostname: process.env.HOST ?? "127.0.0.1",
	// Resolving playback can take seconds before the first byte, past Bun's default of 10.
	idleTimeout: 120,
	// Bun's default allows 128 MiB.
	maxRequestBodySize: 1024 * 1024,
	port: Number(process.env.PORT ?? 3000),
});

console.log(`Sora API listening on ${server.url}`);

for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, async () => {
		await server.stop();
		await db.$client.close();
		process.exit(0);
	});
}
