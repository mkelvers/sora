import type { TimelineShift } from "../streams/align";

export class Script {
	/** A section heading, such as `[Events]`. */
	static readonly #heading = /^\s*\[(?<name>[^\]]+)\]\s*$/u;

	/** A timestamp, `H:MM:SS.cc`. */
	static readonly #timestamp = /^(?<hours>\d+):(?<minutes>\d{2}):(?<seconds>\d{2}(?:\.\d+)?)$/u;

	/** The sections that hold styles: `[V4+ Styles]`, or `[V4 Styles]` in older scripts. */
	static readonly #styleSections = new Set(["v4+ styles", "v4 styles"]);

	/** A font an override block switches to, such as the `Cabin` of `{\fnCabin\b1}`. */
	static readonly #fontOverride = /\\fn(?<name>[^\\}]*)/gu;

	/** A style an override block switches to, such as the `Sign` of `{\rSign}`; a bare `\r` names none. */
	static readonly #styleReset = /\\r(?<name>[^\\}]*)/gu;

	readonly #lines: string[];

	constructor(content: string) {
		this.#lines = content.split(/\r?\n/u);
	}

	static #seconds(value: string) {
		const parts = Script.#timestamp.exec(value.trim())?.groups;

		if (!parts) {
			return null;
		}

		return Number(parts.hours) * 3600 + Number(parts.minutes) * 60 + Number(parts.seconds);
	}

	static #format(seconds: number) {
		const centiseconds = Math.round(seconds * 100);
		const hours = Math.floor(centiseconds / 360_000);
		const minutes = String(Math.floor(centiseconds / 6000) % 60).padStart(2, "0");
		const wholeSeconds = String(Math.floor(centiseconds / 100) % 60).padStart(2, "0");
		const fraction = String(centiseconds % 100).padStart(2, "0");

		return `${hours}:${minutes}:${wholeSeconds}.${fraction}`;
	}

	get fonts() {
		const styles = new Map(
			this.#entries()
				.filter(({ section, kind }) => Script.#styleSections.has(section) && kind === "style")
				.map(
					({ fields }) =>
						[
							fields.get("name")?.trim().toLowerCase() ?? "",
							Script.#family(fields.get("fontname") ?? ""),
						] as const,
				),
		);

		const used = new Set<string>();
		const fonts = new Set<string>();

		const lines = this.#entries().filter(
			({ section, kind }) => section === "events" && kind === "dialogue",
		);

		for (const { fields } of lines) {
			used.add(fields.get("style")?.trim().toLowerCase() ?? "default");
			const text = fields.get("text") ?? "";

			for (const match of text.matchAll(Script.#fontOverride)) {
				const switched = match.groups?.name?.trim();

				if (switched) {
					fonts.add(Script.#family(switched));
				}
			}

			for (const match of text.matchAll(Script.#styleReset)) {
				const reset = match.groups?.name?.trim().toLowerCase();

				if (reset) {
					used.add(reset);
				}
			}
		}

		for (const style of used) {
			// libass draws a line whose style is missing in the default style.
			const font = styles.get(style) ?? styles.get("default");

			if (font) {
				fonts.add(font);
			}
		}

		return fonts;
	}

	retime(shifts: TimelineShift[]) {
		const shiftAt = (start: number) =>
			shifts.findLast((candidate) => candidate.from <= start) ?? shifts[0];

		const lines: string[] = [];
		let section = "";
		let format: string[] = [];

		for (const line of this.#lines) {
			const heading = Script.#heading.exec(line)?.groups?.name;

			if (heading) {
				section = heading.trim().toLowerCase();
			}

			if (section === "events" && /^format\s*:/iu.test(line)) {
				format = Script.#names(line);
			}

			const dialogue = section === "events" && /^dialogue\s*:/iu.test(line);
			const startIndex = format.indexOf("start");
			const endIndex = format.indexOf("end");

			if (!dialogue) {
				lines.push(line);
				continue;
			}

			// Left as it is, the line would show at the sub's time on another encode.
			if (startIndex === -1 || endIndex === -1) {
				throw new Error("The script's events name no start and end to move");
			}

			const colon = line.indexOf(":");
			const values = Script.#split(line.slice(colon + 1), format.length);
			const start = Script.#seconds(values[startIndex] ?? "");
			const end = Script.#seconds(values[endIndex] ?? "");

			if (start === null || end === null) {
				lines.push(line);
				continue;
			}

			// The end keeps the start's shift, so an animated sign's frames stay joined.
			const shift = shiftAt(start);

			const move = (time: number) => {
				if (!shift) {
					return time;
				}

				return time + shift.offset + shift.rate * (time - shift.from);
			};

			const movedStart = move(start);

			if (movedStart < 0) {
				continue;
			}

			values[startIndex] = Script.#format(movedStart);
			values[endIndex] = Script.#format(move(end));
			lines.push(`${line.slice(0, colon)}: ${values.join(",")}`);
		}

		return lines.join("\n");
	}

	static #family(name: string) {
		// `@` asks libass for the same font set vertically.
		return name.trim().replace(/^@/u, "").toLowerCase();
	}

	static #names(line: string) {
		return line
			.slice(line.indexOf(":") + 1)
			.split(",")
			.map((name) => name.trim().toLowerCase());
	}

	static #split(values: string, count: number) {
		// The last field, the text, may hold commas.
		const parts = values.split(",");

		return [
			...parts.slice(0, count - 1).map((value) => value.trim()),
			parts.slice(count - 1).join(","),
		];
	}

	*#entries() {
		let section = "";
		const formats = new Map<string, string[]>();

		for (const line of this.#lines) {
			const heading = Script.#heading.exec(line)?.groups?.name;

			if (heading) {
				section = heading.trim().toLowerCase();
				continue;
			}

			const colon = line.indexOf(":");

			if (colon === -1 || line.startsWith(";")) {
				continue;
			}

			const kind = line.slice(0, colon).trim().toLowerCase();

			if (kind === "format") {
				formats.set(section, Script.#names(line));
				continue;
			}

			const format = formats.get(section);

			if (!format) {
				continue;
			}

			const values = Script.#split(line.slice(colon + 1), format.length);

			yield {
				fields: new Map(format.map((name, index) => [name, values[index] ?? ""])),
				kind,
				section,
			};
		}
	}
}
