import { describe, expect, spyOn, test } from "bun:test";

import { day, formatRetryAfter, hour, minute, parseRetryAfter, second, wait, within } from "./time";

describe("durations", () => {
	test("are milliseconds", () => {
		expect(second).toBe(1000);
		expect(minute).toBe(60_000);
		expect(hour).toBe(3_600_000);
		expect(day).toBe(86_400_000);
	});
});

describe("parseRetryAfter", () => {
	const now = Date.parse("2026-10-15T12:00:00Z");

	test("reads seconds", () => {
		expect(parseRetryAfter("30", now)).toBe(30_000);
		expect(parseRetryAfter("0", now)).toBe(0);
	});

	test("reads an HTTP date", () => {
		expect(parseRetryAfter("Thu, 15 Oct 2026 12:01:00 GMT", now)).toBe(60_000);
		expect(parseRetryAfter("Thu, 15 Oct 2026 11:00:00 GMT", now)).toBe(0);
	});

	test("returns null when absent or unreadable", () => {
		expect(parseRetryAfter(null, now)).toBeNull();
		expect(parseRetryAfter("", now)).toBeNull();
		expect(parseRetryAfter("soon", now)).toBeNull();
		expect(parseRetryAfter("-5", now)).toBeNull();
	});
});

describe("formatRetryAfter", () => {
	test("rounds up to whole seconds", () => {
		expect(formatRetryAfter(1001)).toBe("2");
		expect(formatRetryAfter(30_000)).toBe("30");
	});
});

describe("wait", () => {
	test("settles once the time has passed", async () => {
		const startedAt = performance.now();

		await wait(50);

		expect(performance.now() - startedAt).toBeGreaterThanOrEqual(45);
	});

	test("rejects with the reason it was aborted with, before the time has passed", async () => {
		const stopping = new AbortController();
		const startedAt = performance.now();
		const waiting = wait(10 * second, stopping.signal);

		stopping.abort(new Error("The scheduler stops"));

		await expect(waiting).rejects.toThrow("The scheduler stops");
		expect(performance.now() - startedAt).toBeLessThan(1000);
	});

	test("rejects at once when its signal is already aborted", async () => {
		await expect(wait(10 * second, AbortSignal.abort(new Error("Stopped")))).rejects.toThrow(
			"Stopped",
		);
	});

	test("leaves no listener on its signal once it settles", async () => {
		const { signal } = new AbortController();
		const added = spyOn(signal, "addEventListener");
		const removed = spyOn(signal, "removeEventListener");

		await wait(10, signal);

		expect(added).toHaveBeenCalledTimes(1);
		expect(removed).toHaveBeenCalledTimes(1);
	});
});

describe("within", () => {
	test("gives the value or the error of work that settles in time", async () => {
		const cause = new TypeError("down");
		expect(await within(Promise.resolve(1), 1000)).toBe(1);
		await expect(within(Promise.reject(cause), 1000)).rejects.toBe(cause);
	});

	test("rejects for work that never settles", async () => {
		const { promise } = Promise.withResolvers<never>();
		await expect(within(promise, 10)).rejects.toThrow("within 0.01 seconds");
	});
});
