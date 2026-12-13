import type { StreamTargetKind } from "./token";

/** One tag line of an HLS playlist, without surrounding whitespace. */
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

	/** What the URI in the tag's `URI` attribute points at; `null` for a tag without one. */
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

	/** Whether the tag is an audio rendition. */
	get audio() {
		return Tag.#audioRendition.test(this.#text);
	}

	/** The rendition's `LANGUAGE`, if it names one. */
	get language() {
		return Tag.#language.exec(this.#text)?.groups?.language;
	}

	/** The rendition's `GROUP-ID`; empty when it names none. */
	get group() {
		return Tag.#group.exec(this.#text)?.groups?.group ?? "";
	}

	/** Whether the rendition is the one players start with (`DEFAULT=YES`). */
	get isDefault() {
		return Tag.#chosen.test(this.#text);
	}

	/** The tag's `URI`; a rendition without one is carried in the variant stream. */
	get uri() {
		return Tag.#uri.exec(this.#text)?.groups?.uri;
	}

	/** Whether the tag introduces a variant stream, whose URI is on the next line. */
	get variant() {
		return this.#text.startsWith("#EXT-X-STREAM-INF:");
	}

	/** The variant's `BANDWIDTH`, in bits per second; infinite when it names none. */
	get bandwidth() {
		return Number(Tag.#bandwidth.exec(this.#text)?.groups?.bandwidth ?? Number.POSITIVE_INFINITY);
	}

	/** The `GROUP-ID` of the audio renditions the variant plays, if it names one. */
	get audioGroup() {
		return Tag.#audioGroup.exec(this.#text)?.groups?.group;
	}

	/** The tag with `DEFAULT` and `AUTOSELECT` set to `value`, each added when missing. */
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
