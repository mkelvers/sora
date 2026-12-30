import { db } from "@sora/core/database";

import { app } from "./app";

const server = Bun.serve({
	fetch: app.fetch,
	hostname: process.env.HOST ?? "127.0.0.1",
	// Resolving playback can take seconds before the first byte, past Bun's default of 10.
	idleTimeout: 120,
	// Sized for a library import, as the web app's BODY_SIZE_LIMIT is. Other routes allow 1 MiB.
	maxRequestBodySize: 25 * 1024 * 1024,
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
