import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import http from "node:http";

import { readAudio, restAfter } from "./download";
import { sampleRate } from "./whisper";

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

	/**
	 * Serves a playlist of one segment at http://cdn.example.com/audio.m3u8,
	 * answering for the segment with `segment`.
	 */
	const serve = (segment: () => Response) => {
		const server = Bun.serve({
			fetch: (request) => {
				if (new URL(request.url).pathname.endsWith(".m3u8")) {
					return new Response(
						"#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nsegment.ts\n#EXT-X-ENDLIST\n",
					);
				}

				return segment();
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
	};

	test("stops waiting out a throttled host, and ffmpeg, once its signal is aborted", async () => {
		const spawned = spyOn(Bun, "spawn");

		// The host refuses the segment with 429; the download would wait ten
		// minutes before asking again.
		serve(
			() =>
				// Longer than a read waits out, so the read hands the 429 back.
				new Response("Too many requests", {
					headers: {
						"Retry-After": "600",
					},
					status: 429,
				}),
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

	test("keeps missing sound as silence, so what follows is heard when it plays", async () => {
		// Six seconds of a tone, without the sound from 2 to 4 seconds.
		const tone = Bun.spawnSync([
			"ffmpeg",
			"-loglevel",
			"error",
			"-f",
			"lavfi",
			"-i",
			"sine=duration=6,aselect='not(between(t,2,4))'",
			"-c:a",
			"aac",
			"-f",
			"mpegts",
			"pipe:1",
		]);

		serve(() => new Response(tone.stdout));

		const { missingSeconds, wav } = await readAudio(
			{
				headers: {},
				url: "http://cdn.example.com/audio.m3u8",
			},
			{
				keepGoing: () => Promise.resolve(true),
			},
		);

		/** The loudest sample between two times, after ffmpeg's 78-byte header. */
		const loudest = (from: number, to: number) => {
			const samples = new DataView(wav.buffer, wav.byteOffset + 78);

			return Math.max(
				...Array.from(
					{
						length: (to - from) * sampleRate,
					},
					(_, index) => Math.abs(samples.getInt16((from * sampleRate + index) * 2, true)),
				),
			);
		};

		expect(missingSeconds).toBeCloseTo(2, 1);
		expect((wav.length - 78) / 2 / sampleRate).toBeCloseTo(6, 0);
		expect(loudest(0.5, 1.5)).toBeGreaterThan(1000);
		expect(loudest(2.5, 3.5)).toBe(0);
		expect(loudest(4.5, 5.5)).toBeGreaterThan(1000);
	});
});
