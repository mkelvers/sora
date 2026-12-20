import { readFile } from "node:fs/promises";

import { attempt } from "@sora/shared";

/** The machine's memory, as Linux lists it in a file such as `/proc/meminfo`. */
export class Memory {
	readonly #file: string;

	constructor(file: string) {
		this.#file = file;
	}

	/**
	 * Bytes available without swapping, for the whole machine even in a container. `null` off
	 * Linux.
	 */
	async available(): Promise<number | null> {
		const { data: text, error } = await attempt(readFile(this.#file, "utf-8"));

		if (error) {
			if ("code" in error && error.code === "ENOENT") {
				return null;
			}

			throw error;
		}

		const kilobytes = /^MemAvailable:\s+(?<kilobytes>\d+) kB$/mu.exec(text)?.groups?.kilobytes;

		if (!kilobytes) {
			throw new Error(`${this.#file} lists no MemAvailable`);
		}

		return Number(kilobytes) * 1024;
	}
}
