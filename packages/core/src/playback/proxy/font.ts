import { attempt } from "@sora/shared";

export class FontFiles {
	/** The most files sent whole when a family matches none by name; libass reads their real names. */
	static readonly #wholeSetLimit = 12;

	/** The shortest file name a family may start with, so `ar.ttf` does not match `Arial`. */
	static readonly #shortestPrefix = 5;

	/** The shortest family found inside a longer file name, as `Amerigo BT` in `ufonts.com_amerigo-bt-bold.ttf`. */
	static readonly #shortestInside = 8;

	/** Arial Unicode MS, some 20 MB, whose name starts like Arial's. */
	static readonly #arialUnicode = "arialunicode";

	readonly #urls: readonly string[];

	constructor(urls: readonly string[]) {
		this.#urls = urls;
	}

	static #normalized(name: string) {
		return name.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
	}

	static #stems(url: string) {
		const name = new URL(url).pathname.split("/").pop() ?? "";
		// A stray `%`, as in `100%.ttf`, is no escape.
		const file = attempt(() => decodeURIComponent(name)).data ?? name;
		const stem = FontFiles.#normalized(file.replace(/\.[^.]+$/u, "").replace(/_\d+$/u, ""));
		// Windows names a weight onto the file, as `timesbd` for Times New Roman Bold.
		const unweighted = stem.replace(/(?:bd|bi|z)$/u, "");

		if (unweighted !== stem && unweighted.length >= FontFiles.#shortestPrefix) {
			return [stem, unweighted];
		}

		return [stem];
	}

	static #matches(stem: string, family: string) {
		if (stem.startsWith(FontFiles.#arialUnicode)) {
			return family.startsWith(FontFiles.#arialUnicode);
		}

		return (
			stem.startsWith(family) ||
			(stem.length >= FontFiles.#shortestPrefix && family.startsWith(stem)) ||
			(family.length >= FontFiles.#shortestInside && stem.includes(family))
		);
	}

	for(families: ReadonlySet<string>) {
		const wanted = families
			.values()
			.map((family) => FontFiles.#normalized(family))
			.filter(Boolean)
			.toArray();

		const stems = new Map(this.#urls.map((url) => [url, FontFiles.#stems(url)]));

		const matched = this.#urls.filter((url) =>
			wanted.some((family) => stems.get(url)?.some((stem) => FontFiles.#matches(stem, family))),
		);

		const named = wanted.every((family) =>
			matched.some((url) => stems.get(url)?.some((stem) => FontFiles.#matches(stem, family))),
		);

		if (!named && this.#urls.length <= FontFiles.#wholeSetLimit) {
			return {
				complete: true,
				urls: [...this.#urls],
			};
		}

		return {
			complete: named,
			urls: matched,
		};
	}
}
