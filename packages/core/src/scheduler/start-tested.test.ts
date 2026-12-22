import { describe, expect, mock, test } from "bun:test";

import { hour, minute } from "@sora/shared";

import { startTested } from "./start-tested";

describe("startTested", () => {
	test("starts the worker once its test passes", async () => {
		const worker = {
			stop: mock(() => Promise.resolve()),
		};

		const started = await startTested({
			binary: "/opt/realesrgan/realesrgan-ncnn-vulkan",
			name: "upscaling",
			signal: new AbortController().signal,
			start: () => Promise.resolve(worker),
			test: () => Promise.resolve(),
		});

		expect(started).toBe(worker);
	});

	test("tries a failed test again, twice as long after each failure, then starts", async () => {
		const waits: number[] = [];
		let tests = 0;

		const started = await startTested({
			binary: "/opt/realesrgan/realesrgan-ncnn-vulkan",
			name: "upscaling",
			pause: (ms) => {
				waits.push(ms);

				return Promise.resolve();
			},
			signal: new AbortController().signal,
			start: () =>
				Promise.resolve({
					stop: () => Promise.resolve(),
				}),
			test: () => {
				tests += 1;

				if (tests < 3) {
					return Promise.reject(new Error("the upscaler finds no graphics card"));
				}

				return Promise.resolve();
			},
		});

		expect(started).not.toBeNull();
		expect(waits).toEqual([10 * minute, 20 * minute]);
	});

	test("waits at most an hour between tries, and never gives up on its own", async () => {
		const waits: number[] = [];
		let tests = 0;

		await startTested({
			binary: "/opt/realesrgan/realesrgan-ncnn-vulkan",
			name: "upscaling",
			pause: (ms) => {
				waits.push(ms);

				return Promise.resolve();
			},
			signal: new AbortController().signal,
			start: () =>
				Promise.resolve({
					stop: () => Promise.resolve(),
				}),
			test: () => {
				tests += 1;

				if (tests < 8) {
					return Promise.reject(new Error("the upscaler finds no graphics card"));
				}

				return Promise.resolve();
			},
		});

		expect(waits).toEqual([10 * minute, 20 * minute, 40 * minute, hour, hour, hour, hour]);
	});

	test("tries again when the worker could not start", async () => {
		let starts = 0;

		const started = await startTested({
			binary: "/opt/realesrgan/realesrgan-ncnn-vulkan",
			name: "upscaling",
			pause: () => Promise.resolve(),
			signal: new AbortController().signal,
			start: () => {
				starts += 1;

				if (starts === 1) {
					return Promise.reject(new Error("The database cannot be reached"));
				}

				return Promise.resolve({
					stop: () => Promise.resolve(),
				});
			},
			test: () => Promise.resolve(),
		});

		expect(started).not.toBeNull();
		expect(starts).toBe(2);
	});

	test("gives up when the scheduler stops while it waits to try again", async () => {
		const stopping = new AbortController();

		const start = mock(() =>
			Promise.resolve({
				stop: () => Promise.resolve(),
			}),
		);

		const startedAt = performance.now();

		const started = startTested({
			binary: "/opt/realesrgan/realesrgan-ncnn-vulkan",
			name: "upscaling",
			signal: stopping.signal,
			start,
			test: () => Promise.reject(new Error("the upscaler finds no graphics card")),
		});

		await Bun.sleep(50);
		stopping.abort();

		expect(await started).toBeNull();
		expect(start).not.toHaveBeenCalled();
		expect(performance.now() - startedAt).toBeLessThan(2000);
	});

	test("stops a worker that started as the scheduler stopped", async () => {
		const stopping = new AbortController();

		const worker = {
			stop: mock(() => Promise.resolve()),
		};

		const started = await startTested({
			binary: "/opt/realesrgan/realesrgan-ncnn-vulkan",
			name: "upscaling",
			signal: stopping.signal,
			start: () => {
				stopping.abort();

				return Promise.resolve(worker);
			},
			test: () => Promise.resolve(),
		});

		expect(started).toBeNull();
		expect(worker.stop).toHaveBeenCalledTimes(1);
	});

	test("never tests a worker whose binary is not set", async () => {
		const workerTest = mock(() => Promise.resolve());

		const started = await startTested({
			binary: null,
			name: "upscaling",
			signal: new AbortController().signal,
			start: () =>
				Promise.resolve({
					stop: () => Promise.resolve(),
				}),
			test: workerTest,
		});

		expect(started).toBeNull();
		expect(workerTest).not.toHaveBeenCalled();
	});
});
