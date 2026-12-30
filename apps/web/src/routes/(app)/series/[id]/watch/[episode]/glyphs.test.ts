import { expect, test } from "bun:test";

import { canDraw } from "./glyphs";

class FontFile {
	readonly #first: number;
	readonly #last: number;

	constructor(first: string, last: string) {
		this.#first = first.codePointAt(0) ?? 0;
		this.#last = last.codePointAt(0) ?? 0;
	}

	static #file(encoding: number, subtable: DataView<ArrayBuffer>) {
		const cmap = 28;
		const bytes = new Uint8Array(cmap + 12 + subtable.byteLength);
		const view = new DataView(bytes.buffer);
		view.setUint32(0, 0x1_00_00);
		view.setUint16(4, 1);
		bytes.set(new TextEncoder().encode("cmap"), 12);
		view.setUint32(20, cmap);
		view.setUint16(cmap + 2, 1);
		view.setUint16(cmap + 4, 3);
		view.setUint16(cmap + 6, encoding);
		view.setUint32(cmap + 8, 12);
		bytes.set(new Uint8Array(subtable.buffer), cmap + 12);

		return bytes;
	}

	get segments() {
		const view = new DataView(new ArrayBuffer(32));
		view.setUint16(0, 4);
		view.setUint16(6, 4);
		view.setUint16(14, this.#last);
		view.setUint16(16, 0xff_ff);
		view.setUint16(20, this.#first);
		view.setUint16(22, 0xff_ff);
		view.setUint16(26, 1);

		return FontFile.#file(1, view);
	}

	get groups() {
		const view = new DataView(new ArrayBuffer(28));
		view.setUint16(0, 12);
		view.setUint32(12, 1);
		view.setUint32(16, this.#first);
		view.setUint32(20, this.#last);
		view.setUint32(24, 1);

		return FontFile.#file(10, view);
	}
}

const line = "[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,標準,,0,0,0,,";

test("refuses a font without the script's letters, as the Arial of Death Note's Japanese", () => {
	expect(canDraw(`${line}ねんね`, [new FontFile("A", "z").segments])).toBe(false);
});

test("takes fonts that have every letter between them", () => {
	const hiragana = new FontFile("ぁ", "ゖ").segments;
	const kanji = new FontFile("一", "鿿").groups;

	expect(canDraw(`${line}ねんね髑髏`, [hiragana, kanji])).toBe(true);
	expect(canDraw(`${line}ねんね髑髏`, [hiragana])).toBe(false);
});

test("asks no font for Latin letters, punctuation, overrides and field names", () => {
	expect(canDraw(`${line}{\\fn標準}Hello, world…`, [])).toBe(true);
});

test("counts a font it cannot read as empty", () => {
	expect(canDraw(`${line}ねんね`, [new Uint8Array([1, 2, 3])])).toBe(false);
});
