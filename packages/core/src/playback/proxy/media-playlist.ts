import type { StreamTarget } from "./token";

export class MediaPlaylist {
	targets: StreamTarget[] = [];
	#arrived = 0;
	#arrivedBytes = 0;

	/** How much room to keep for a segment whose size is not known until it arrives. */
	get expectedBytes() {
		/** Assumed at first, so segments far larger than usual still fit in memory. */
		const unknownSegmentBytes = 20 * 1024 * 1024;

		/** Init sections and opening segments can be tiny, so a few sizes say little. */
		const enoughSegments = 8;

		if (this.#arrived < enoughSegments) {
			return unknownSegmentBytes;
		}

		return (2 * this.#arrivedBytes) / this.#arrived;
	}

	arrived(bytes: number) {
		this.#arrived += 1;
		this.#arrivedBytes += bytes;
	}
}
