export class CueText {
	/**
	 * ASS override blocks, such as `{\an8}` or `{\i1}`, and the `{=1393}` some
	 * conversions number an animated sign's frames with.
	 */
	static readonly #override = /\{[\\=][^}]*\}/gu;

	/** A vector drawing, such as `m 0 0 l 300 0 300 70 0 70`: nothing but commands and points. */
	static readonly #drawing = /^m(?:\s+-?[\d.]+){2}(?:\s+(?:[mnlbspc]|-?[\d.]+))*$/u;

	/** Spaces at the start or end of a line, hard spaces included. */
	static readonly #edgeSpace = /^[ \t ]+|[ \t ]+$/gmu;

	/** Any markup tag, such as `<i>` or `</b>`. */
	static readonly #markup = /<[^>]*>/gu;

	static readonly #boldTag = /<\/?b>/gu;

	readonly #text: string;

	constructor(text: string) {
		this.#text = text;
	}

	static marksSigns(texts: readonly CueText[]) {
		/** The least share of a track's cues its plain dialogue makes up when bold marks signs. */
		const dialogueShare = 0.1;

		// Some tracks bold their dialogue too, and their bold marks no signs.
		const plain = texts.filter((text) => !text.sign).length;

		return plain >= texts.length * dialogueShare;
	}

	get clean() {
		const unescaped = this.#text
			.replaceAll(CueText.#override, "")
			.replaceAll("\\N", "\n")
			.replaceAll("\\n", " ")
			.replaceAll("\\h", "\u00A0");

		const text = unescaped.replaceAll(CueText.#edgeSpace, "").trim();

		if (CueText.#drawing.test(new CueText(text).plain.trim())) {
			return "";
		}

		return text;
	}

	get plain() {
		return this.#text.replaceAll(CueText.#markup, "");
	}

	get words() {
		return this.plain.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	}

	get sign() {
		const text = this.#text;

		if (!text.startsWith("<b>")) {
			return false;
		}

		let depth = 0;
		let after = 0;

		for (const tag of text.matchAll(CueText.#boldTag)) {
			const textOutsideBold = depth === 0 && new CueText(text.slice(after, tag.index)).plain.trim();

			if (textOutsideBold) {
				return false;
			}

			if (tag[0] === "<b>") {
				depth += 1;
			} else {
				depth = Math.max(0, depth - 1);
			}

			after = tag.index + tag[0].length;
		}

		return depth > 0 || !new CueText(text.slice(after)).plain.trim();
	}
}
