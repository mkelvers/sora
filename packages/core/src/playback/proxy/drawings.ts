import { StreamUpstreamError } from "./upstream-error";

export class WithoutDrawings {
	/** A line that starts as a drawing does, `m` and a point, after any markup. */
	static readonly #drawing = /^(?:<[^>]*>|\{[^}]*\})*m(?:[ \t]+-?[\d.]+){2}(?=[\s<]|$)/u;

	readonly #kept: string[] = [];
	#held = 0;
	/** The start of a line whose end has not arrived. */
	#rest = "";

	push(chunk: Uint8Array) {
		// One character a byte, so the bytes come back as they were.
		const lines = (this.#rest + Buffer.from(chunk).toString("latin1")).split("\n");
		this.#rest = lines.pop() ?? "";
		this.#keep(lines.map((line) => `${line}\n`));
	}

	bytes() {
		this.#keep([this.#rest]);
		this.#rest = "";

		return new Uint8Array(Buffer.from(this.#kept.join(""), "latin1"));
	}

	#keep(lines: string[]) {
		const maximumLength = 8 * 1024 * 1024;

		const kept = lines.filter((line) => !WithoutDrawings.#drawing.test(line)).join("");

		this.#held += kept.length;

		if (this.#held > maximumLength) {
			throw new StreamUpstreamError(
				`Upstream subtitles are larger than ${maximumLength} bytes without their drawings`,
				null,
			);
		}

		this.#kept.push(kept);
	}
}
