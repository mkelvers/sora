import { afterEach, beforeEach, expect, jest, test } from "bun:test";

import { minute } from "@sora/shared";

import { Preparations } from "./preparations";

class Fixture {
	static episode(number: number, seriesId = "series") {
		return {
			episode: String(number),
			seriesId,
		};
	}

	readonly begun: string[] = [];
	readonly stopped: string[] = [];
	readonly failing = new Set<string>();

	readonly preparations = new Preparations((address) => {
		const name = `${address.seriesId}/${address.episode}`;
		const { failing, stopped } = this;
		this.begun.push(name);

		return {
			get failed() {
				return failing.has(name);
			},
			stop: () => stopped.push(name),
			take: (url: string, start: number) => `${url}@${start}`,
		};
	});
}

beforeEach(() => {
	jest.useFakeTimers();
});

afterEach(() => {
	jest.useRealTimers();
});

test("prepares an episode once, and hands it over once", () => {
	const { preparations, begun } = new Fixture();
	preparations.prepare(Fixture.episode(1));
	preparations.prepare(Fixture.episode(1));

	expect(begun).toEqual(["series/1"]);
	expect(preparations.take(Fixture.episode(1), "a.m3u8", 700)).toBe("a.m3u8@700");
	expect(preparations.take(Fixture.episode(1), "a.m3u8", 700)).toBeUndefined();
});

test("keeps the three episodes asked for last", () => {
	const { preparations, stopped } = new Fixture();
	preparations.prepare(Fixture.episode(1));
	preparations.prepare(Fixture.episode(2));
	preparations.prepare(Fixture.episode(3));
	preparations.prepare(Fixture.episode(1));
	preparations.prepare(Fixture.episode(4));

	expect(stopped).toEqual(["series/2"]);
});

test("starts over when preparing failed", () => {
	const { preparations, begun, failing } = new Fixture();
	preparations.prepare(Fixture.episode(1));
	failing.add("series/1");
	preparations.prepare(Fixture.episode(1));

	expect(begun).toEqual(["series/1", "series/1"]);
});

test("drops an episode nobody opened", () => {
	const { preparations, stopped } = new Fixture();
	preparations.prepare(Fixture.episode(1));
	jest.advanceTimersByTime(10 * minute);

	expect(stopped).toEqual(["series/1"]);
	expect(preparations.take(Fixture.episode(1), "a.m3u8", 0)).toBeUndefined();
});

test("renewing drops what was prepared for that series only", () => {
	const { preparations, begun, stopped } = new Fixture();
	preparations.prepare(Fixture.episode(1));
	preparations.prepare(Fixture.episode(1, "other"));
	preparations.renew(Fixture.episode(2));

	expect(stopped).toEqual(["series/1"]);
	expect(begun).toEqual(["series/1", "other/1", "series/2"]);
});

test("stops at twenty episodes a minute, so opening one is never refused", () => {
	const { preparations, begun } = new Fixture();

	for (let number = 1; number <= 30; number += 1) {
		preparations.prepare(Fixture.episode(number));
	}

	expect(begun).toHaveLength(20);

	jest.advanceTimersByTime(minute);
	preparations.prepare(Fixture.episode(31));

	expect(begun).toHaveLength(21);
});
