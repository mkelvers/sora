import { describe, expect, test } from "bun:test";

import { localPath } from "./destination";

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
