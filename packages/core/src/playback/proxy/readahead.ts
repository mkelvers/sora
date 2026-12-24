import { attempt } from "@sora/shared";

import { Download } from "./download";
import type { Segment } from "./download";
import type { StreamTarget } from "./token";
import { StreamUpstreamError } from "./upstream-error";

/** Segments kept in memory, oldest dropped first. */
const cacheBudgetBytes = 256 * 1024 * 1024;

interface Position {
	targets: StreamTarget[];
	index: number;
}

class Readahead {
	readonly #positions = new Map<string, Position>();
	readonly #segments = new Map<string, Promise<Segment>>();
	readonly #sizes = new Map<string, number>();
	#cachedBytes = 0;
	#fetchingAhead = 0;

	remember(targets: StreamTarget[]) {
		/** Playlists whose segment order is remembered, oldest dropped first. */
		const rememberedSegments = 20_000;

		for (const [index, target] of targets.entries()) {
			this.#positions.delete(target.url);
			this.#positions.set(target.url, {
				index,
				targets,
			});
		}

		for (const url of this.#positions.keys()) {
			if (this.#positions.size <= rememberedSegments) {
				break;
			}

			this.#positions.delete(url);
		}
	}

	warm(targets: StreamTarget[]) {
		for (const target of targets) {
			void this.#loadAhead(target);
		}
	}

	async read(target: StreamTarget, preparing = false) {
		/**
		 * Hosts serve new segments at about the stream's own bitrate, so only parallel fetches
		 * let playback get ahead.
		 */
		let segmentsAhead = 32;

		if (preparing) {
			segmentsAhead = 2;
		}

		const segment = this.#load(target);
		this.#fetchAhead(target, segmentsAhead);

		return await segment;
	}

	#evict(keep: string) {
		for (const url of this.#segments.keys()) {
			if (this.#cachedBytes <= cacheBudgetBytes) {
				break;
			}

			const size = this.#sizes.get(url);

			if (url === keep || size === undefined) {
				continue;
			}

			this.#segments.delete(url);
			this.#sizes.delete(url);
			this.#cachedBytes -= size;
		}
	}

	#load(target: StreamTarget) {
		const cached = this.#segments.get(target.url);

		if (cached) {
			this.#segments.delete(target.url);
			this.#segments.set(target.url, cached);

			return cached;
		}

		const pending = new Download(target).segment();
		this.#segments.set(target.url, pending);
		attempt(this.#track(target, pending));

		return pending;
	}

	async #track(target: StreamTarget, pending: Promise<Segment>) {
		const { data: segment, error } = await attempt(pending);

		if (error) {
			if (this.#segments.get(target.url) === pending) {
				this.#segments.delete(target.url);
			}

			return;
		}

		if (this.#segments.get(target.url) !== pending) {
			return;
		}

		this.#sizes.set(target.url, segment.bytes.byteLength);
		this.#cachedBytes += segment.bytes.byteLength;
		this.#evict(target.url);
	}

	async #loadAhead(target: StreamTarget) {
		/**
		 * What a segment still being fetched ahead counts for against the budget, since
		 * its size is not known until it arrives.
		 */
		const expectedSegmentBytes = 8 * 1024 * 1024;

		const full = this.#cachedBytes + this.#fetchingAhead * expectedSegmentBytes > cacheBudgetBytes;

		if (this.#segments.has(target.url) || full) {
			return;
		}

		this.#fetchingAhead += 1;
		const { error } = await attempt(this.#load(target));
		this.#fetchingAhead -= 1;

		if (error && !(error instanceof StreamUpstreamError)) {
			console.error(`Fetching ${target.url} ahead failed: ${error.message}`);
		}
	}

	#fetchAhead(target: StreamTarget, segmentsAhead: number) {
		const position = this.#positions.get(target.url);

		if (!position) {
			return;
		}

		for (const next of position.targets.slice(
			position.index + 1,
			position.index + 1 + segmentsAhead,
		)) {
			void this.#loadAhead(next);
		}
	}
}

export const readahead = new Readahead();
