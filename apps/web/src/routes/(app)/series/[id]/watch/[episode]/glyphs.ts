import { attempt } from "@sora/shared";

class Font {
	readonly #view: DataView;
	readonly #maps: number[];

	static #tag(name: string) {
		return new DataView(new TextEncoder().encode(name).buffer).getUint32(0);
	}

	constructor(bytes: Uint8Array) {
		this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		this.#maps = this.#subtables();
	}

	has(code: number) {
		return this.#maps.some((map) => {
			const format = this.#view.getUint16(map);

			if (format === 12) {
				return this.#inGroups(map, code);
			}

			return format === 4 && code <= 0xff_ff && this.#inSegments(map, code);
		});
	}

	#subtables() {
		const view = this.#view;
		let start = 0;

		if (view.getUint32(0) === Font.#tag("ttcf")) {
			start = view.getUint32(12);
		}

		const cmap = Array.from(
			{
				length: view.getUint16(start + 4),
			},
			(_, index) => start + 12 + index * 16,
		).find((record) => view.getUint32(record) === Font.#tag("cmap"));

		if (cmap === undefined) {
			return [];
		}

		const table = view.getUint32(cmap + 8);

		return Array.from(
			{
				length: view.getUint16(table + 2),
			},
			(_, index) => table + 4 + index * 8,
		)
			.filter((record) => {
				const platform = view.getUint16(record);
				const encoding = view.getUint16(record + 2);

				return platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
			})
			.map((record) => table + view.getUint32(record + 4));
	}

	#inGroups(map: number, code: number) {
		const view = this.#view;
		const groups = view.getUint32(map + 12);

		for (let index = 0; index < groups; index += 1) {
			const group = map + 16 + index * 12;

			if (code <= view.getUint32(group + 4)) {
				return code >= view.getUint32(group);
			}
		}

		return false;
	}

	#inSegments(map: number, code: number) {
		const view = this.#view;
		const size = view.getUint16(map + 6);
		const ends = map + 14;
		const starts = ends + size + 2;

		for (let segment = 0; segment < size; segment += 2) {
			if (code > view.getUint16(ends + segment)) {
				continue;
			}

			const start = view.getUint16(starts + segment);

			if (code < start) {
				return false;
			}

			const delta = view.getUint16(starts + size + segment);
			const offsetAt = starts + size * 2 + segment;
			const offset = view.getUint16(offsetAt);

			if (offset === 0) {
				return (code + delta) % 0x1_00_00 !== 0;
			}

			return view.getUint16(offsetAt + offset + (code - start) * 2) !== 0;
		}

		return false;
	}
}

export const canDraw = (script: string, fonts: Uint8Array[]) => {
	const letter =
		/^(?![\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Hebrew}\p{Script=Common}\p{Script=Inherited}])[\p{L}\p{M}]$/u;

	const shown = script
		.split(/\r?\n/u)
		.filter((line) => line.startsWith("Dialogue:"))
		.map((line) =>
			line
				.split(",")
				.slice(9)
				.join(",")
				.replaceAll(/\{[^}]*\}/gu, ""),
		)
		.join("");

	const letters = [...new Set(shown)].filter((character) => letter.test(character));

	const readable = fonts.flatMap((bytes) => attempt(() => new Font(bytes)).data ?? []);

	return letters.every((character) =>
		readable.some((font) => attempt(() => font.has(character.codePointAt(0) ?? 0)).data),
	);
};
