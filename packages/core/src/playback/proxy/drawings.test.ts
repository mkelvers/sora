import { describe, expect, test } from "bun:test";

import { WithoutDrawings } from "./drawings";
import { StreamUpstreamError } from "./upstream-error";

describe("WithoutDrawings", () => {
	test("leaves out drawings and keeps every other line, however the bytes are split", () => {
		const file = [
			"WEBVTT",
			"",
			"00:01.000 --> 00:02.000",
			"<b>Whoa!</b>",
			"",
			"00:01.000 --> 00:01.040",
			"<b>{=48728}m 0 654.08 b 2.77 653.97 3.49 656.89</b>",
			"",
			"00:01.040 --> 00:01.080",
			"m 17 0 l 11 8 l 0 11",
			"",
			"00:03.000 --> 00:04.000",
			"m-my 2 cents, Müller",
		].join("\n");

		const subtitles = new WithoutDrawings();
		const bytes = new TextEncoder().encode(file);

		for (let from = 0; from < bytes.length; from += 7) {
			subtitles.push(bytes.slice(from, from + 7));
		}

		expect(new TextDecoder().decode(subtitles.bytes())).toBe(
			[
				"WEBVTT",
				"",
				"00:01.000 --> 00:02.000",
				"<b>Whoa!</b>",
				"",
				"00:01.000 --> 00:01.040",
				"",
				"00:01.040 --> 00:01.080",
				"",
				"00:03.000 --> 00:04.000",
				"m-my 2 cents, Müller",
			].join("\n"),
		);
	});

	test("keeps bytes that are not UTF-8 as they were", () => {
		// "Olé" in Windows-1252.
		const bytes = new Uint8Array([0x4f, 0x6c, 0xe9]);
		const subtitles = new WithoutDrawings();
		subtitles.push(bytes);

		expect(subtitles.bytes()).toEqual(bytes);
	});

	test("refuses a file that stays huge without its drawings, but not one that does not", () => {
		const megabyte = 1024 * 1024;
		const drawing = new TextEncoder().encode(`m 0 0 l ${"1 ".repeat(megabyte / 2)}\n`);
		const text = new TextEncoder().encode(`${"a".repeat(megabyte)}\n`);

		const drawn = new WithoutDrawings();

		for (let index = 0; index < 40; index += 1) {
			drawn.push(drawing);
		}

		expect(drawn.bytes().byteLength).toBe(0);

		const written = new WithoutDrawings();

		expect(() => {
			for (let index = 0; index < 40; index += 1) {
				written.push(text);
			}
		}).toThrow(StreamUpstreamError);
	});
});
