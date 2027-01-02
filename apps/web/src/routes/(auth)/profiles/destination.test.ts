import { describe, expect, test } from "bun:test";

import { afterEditing, localPath } from "./destination";

const origin = "https://sora.example";

describe("localPath", () => {
	test.each(["/series/KXBENNV81", "/search?q=one%20piece", "/"])("keeps %s", (address) => {
		expect(localPath(address, origin)).toBe(address);
	});

	test("keeps only the path of a full address on this site", () => {
		expect(localPath(`${origin}/watchlist?list=1`, origin)).toBe("/watchlist?list=1");
	});

	test.each([
		null,
		"",
		"https://evil.example/",
		"http://sora.example/",
		"https://sora.example.evil.example/",
		"//evil.example",
		"/\\evil.example",
		"\\\\evil.example",
		"/\t/evil.example",
		"/.//evil.example",
		`${origin}//evil.example`,
		"data:text/html,hello",
		"https://",
	])("refuses %p", (address) => {
		expect(localPath(address, origin)).toBeNull();
	});
});

describe("afterEditing", () => {
	test("returns to the page the header was on", () => {
		const opener = encodeURIComponent("/series/KXBENNV81?season=2");

		expect(afterEditing(new URL(`/profiles/1?return=${opener}`, origin))).toBe(
			"/series/KXBENNV81?season=2",
		);
	});

	test("returns to Manage Profiles", () => {
		expect(afterEditing(new URL("/profiles/1", origin))).toBe("/profiles");
	});

	test("keeps where Manage Profiles leads after choosing a profile", () => {
		expect(afterEditing(new URL("/profiles/1?redirect=%2Fsearch%3Fq%3Da%26b", origin))).toBe(
			"/profiles?redirect=%2Fsearch%3Fq%3Da%26b",
		);
	});

	test("falls back to Manage Profiles for an address on another site", () => {
		expect(afterEditing(new URL("/profiles/1?return=https%3A%2F%2Fevil.example", origin))).toBe(
			"/profiles",
		);
	});
});
