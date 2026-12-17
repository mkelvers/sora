import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import http from "node:http";

import { readAudio, restAfter } from "./download";

describe("restAfter", () => {
	test("keeps a large segment to 1.5 MB a second", () => {
		// 4.5 MB at 1.5 MB/s takes three seconds; it arrived in half of one.
		expect(restAfter(4_500_000, 500)).toBe(2500);
	});

	test("keeps small segments two seconds apart", () => {
		expect(restAfter(100_000, 50)).toBe(1950);
	});

	test("does not rest after a segment that took longer than the cap allows", () => {
		expect(restAfter(1_500_000, 2500)).toBe(0);
		expect(restAfter(4_500_000, 3500)).toBe(0);
	});
});

describe("readAudio", () => {
	/** The local servers that stand in for public hosts. */
	const servers: ReturnType<typeof Bun.serve>[] = [];

	afterEach(async () => {
		await Promise.all(servers.splice(0).map((server) => server.stop(true)));
		mock.restore();
	});

	test("stops waiting out a throttled host, and ffmpeg, once its signal is aborted", async () => {
		const spawned = spyOn(Bun, "spawn");

		// A playlist of one segment, which the host refuses with 429; the
		// download would wait ten minutes before asking again.
		const server = Bun.serve({
			fetch: (request) => {
				if (new URL(request.url).pathname.endsWith(".m3u8")) {
					return new Response(
						"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nsegment.ts\n#EXT-X-ENDLIST\n",
					);
				}

				// Longer than a read waits out, so the read hands the 429 back.
				return new Response("Too many requests", {
					headers: {
						"Retry-After": "600",
					},
					status: 429,
				});
			},
			port: 0,
		});

		servers.push(server);

		const local = server.url;
		const realRequest = http.request;

		// The upstream refuses private addresses, so requests to the public-looking
		// host are sent to the local server without that check.
		spyOn(http, "request").mockImplementation(
			(
				url: string | URL | http.RequestOptions,
				options?: http.RequestOptions | ((response: http.IncomingMessage) => void),
				onResponse?: (response: http.IncomingMessage) => void,
			) => {
				if (!(url instanceof URL)) {
					throw new TypeError("The stream request must pass a URL");
				}

				if (!options || !("headers" in options)) {
					throw new TypeError("The stream request must pass options with headers");
				}

				return realRequest(
					new URL(`${url.pathname}${url.search}`, local),
					{
						...options,
						lookup: undefined,
					},
					onResponse,
				);
			},
		);

		const stopping = new AbortController();
		const startedAt = performance.now();

		const reading = readAudio(
			{
				headers: {},
				url: "http://cdn.example.com/audio.m3u8",
			},
			{
				keepGoing: () => Promise.resolve(true),
				signal: stopping.signal,
			},
		);

		await Bun.sleep(300);
		stopping.abort(new Error("The scheduler stops"));

		await expect(reading).rejects.toThrow("The scheduler stops");
		expect(performance.now() - startedAt).toBeLessThan(2000);

		await Bun.sleep(500);

		// Set only once the process has ended.
		expect(spawned.mock.results[0]?.value).toHaveProperty("signalCode", expect.any(String));
	});
});
