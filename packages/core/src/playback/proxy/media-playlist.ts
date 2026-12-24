import type { StreamTarget } from "./token";

export class MediaPlaylist {
	targets: StreamTarget[] = [];
	readonly #sizes = new Map<string, number>();
	#totalBytes = 0;

	learn(url: string, bytes: number) {
		this.#totalBytes += bytes - (this.#sizes.get(url) ?? 0);
		this.#sizes.set(url, bytes);
	}

	expectedBytes(url: string) {
		/** Init sections and opening segments can be tiny, so they are not taken as typical. */
		const leastBytes = 2 * 1024 * 1024;

		const average = this.#totalBytes / Math.max(this.#sizes.size, 1);

		return this.#sizes.get(url) ?? Math.max(leastBytes, 2 * average);
	}
}
