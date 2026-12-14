import { readFile } from "node:fs/promises";

import { attempt } from "@sora/shared";

/** The machine's memory, as Linux lists it in a file such as `/proc/meminfo`. */
export class Memory {
	readonly #file: string;

	constructor(file: string) {
		this.#file = file;
	}

	/**
	 * The bytes the machine can hand new work without swapping: Linux's
	 * `MemAvailable`, free memory plus the caches it can drop. A container
	 * reads the whole machine's, so this counts what the database and the API
	 * use too. `null` where the file is missing, as off Linux.
	 *
	 * @throws {Error} when the file lists no `MemAvailable` or cannot be read.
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
