import type { StreamTargetKind } from "./token";

export class Tag {
	static readonly #audioRendition = /^#EXT-X-MEDIA:(?:.*,)?TYPE=AUDIO(?:,.*)?$/u;
	static readonly #language = /[:,]LANGUAGE="(?<language>[^"]*)"/u;
	static readonly #group = /[:,]GROUP-ID="(?<group>[^"]*)"/u;
	static readonly #preset = /(?<lead>[:,])DEFAULT=[^,]*/u;
	static readonly #autoselect = /(?<lead>[:,])AUTOSELECT=[^,]*/u;
	static readonly #chosen = /[:,]DEFAULT=YES(?:,|$)/u;
	static readonly #uri = /[:,]URI="(?<uri>[^"]*)"/u;
	static readonly #bandwidth = /[:,]BANDWIDTH=(?<bandwidth>\d+)/u;
	static readonly #audioGroup = /[:,]AUDIO="(?<group>[^"]*)"/u;

	readonly #text: string;

	constructor(text: string) {
		this.#text = text;
	}

	get uriKind(): StreamTargetKind | null {
		const rendition =
			this.#text.startsWith("#EXT-X-MEDIA:") || this.#text.startsWith("#EXT-X-I-FRAME-STREAM-INF:");

		if (rendition) {
			return "playlist";
		}

		if (this.#text.startsWith("#EXT-X-MAP:")) {
			return "segment";
		}

		const key =
			this.#text.startsWith("#EXT-X-KEY:") || this.#text.startsWith("#EXT-X-SESSION-KEY:");

		if (key) {
			return "key";
		}

		return null;
	}

	get audio() {
		return Tag.#audioRendition.test(this.#text);
	}

	get language() {
		return Tag.#language.exec(this.#text)?.groups?.language;
	}

	get group() {
		return Tag.#group.exec(this.#text)?.groups?.group ?? "";
	}

	get isDefault() {
		return Tag.#chosen.test(this.#text);
	}

	get uri() {
		return Tag.#uri.exec(this.#text)?.groups?.uri;
	}

	get variant() {
		return this.#text.startsWith("#EXT-X-STREAM-INF:");
	}

	get bandwidth() {
		return Number(Tag.#bandwidth.exec(this.#text)?.groups?.bandwidth ?? Number.POSITIVE_INFINITY);
	}

	get audioGroup() {
		return Tag.#audioGroup.exec(this.#text)?.groups?.group;
	}

	marked(value: string) {
		let tag = this.#text;

		for (const [pattern, name] of [
			[Tag.#preset, "DEFAULT"],
			[Tag.#autoselect, "AUTOSELECT"],
		] as const) {
			if (!pattern.test(tag)) {
				tag = `${tag},${name}=${value}`;

				continue;
			}

			tag = tag.replace(pattern, `$<lead>${name}=${value}`);
		}

		return tag;
	}
}
