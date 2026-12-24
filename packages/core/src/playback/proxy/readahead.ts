import { attempt, minute } from "@sora/shared";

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

export class Readahead {
	readonly #positions = new Map<string, Position>();
	readonly #segments = new Map<string, Promise<Segment>>();
	readonly #sizes = new Map<string, number>();
	/** When each segment a viewer has yet to reach was last in the stretch ahead of them. */
	readonly #neededAt = new Map<string, number>();
	#cachedBytes = 0;
	#reservedBytes = 0;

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

	#evict(incomingBytes: number, keep: string) {
		/** Viewers read a segment every few seconds, so by then they left, paused or skipped. */
		const abandonedAfter = minute;

		for (const url of this.#segments.keys()) {
			if (this.#cachedBytes + this.#reservedBytes + incomingBytes <= cacheBudgetBytes) {
				break;
			}

			const size = this.#sizes.get(url);
			const needed = Date.now() - (this.#neededAt.get(url) ?? 0) < abandonedAfter;
			const spared = url === keep || needed;

			if (spared || size === undefined) {
				continue;
			}

			this.#segments.delete(url);
			this.#sizes.delete(url);
			this.#neededAt.delete(url);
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
				this.#neededAt.delete(target.url);
			}

			return;
		}

		if (this.#segments.get(target.url) !== pending) {
			return;
		}

		this.#sizes.set(target.url, segment.bytes.byteLength);
		this.#cachedBytes += segment.bytes.byteLength;
		this.#evict(0, target.url);
	}

	#expectedBytes(target: StreamTarget) {
		/** Assumed until enough is known; init sections and opening segments can be tiny. */
		const unknownSegmentBytes = 8 * 1024 * 1024;
		const enoughSizes = 3;

		const targets = this.#positions.get(target.url)?.targets ?? [];
		const sizes = targets.flatMap(({ url }) => this.#sizes.get(url) ?? []);

		if (sizes.length < enoughSizes) {
			return unknownSegmentBytes;
		}

		return Math.max(...sizes);
	}

	async #loadAhead(target: StreamTarget) {
		if (this.#segments.has(target.url)) {
			return;
		}

		const expectedBytes = this.#expectedBytes(target);
		this.#evict(expectedBytes, target.url);

		if (this.#cachedBytes + this.#reservedBytes + expectedBytes > cacheBudgetBytes) {
			return;
		}

		this.#neededAt.set(target.url, Date.now());
		this.#reservedBytes += expectedBytes;
		const { error } = await attempt(this.#load(target));
		this.#reservedBytes -= expectedBytes;

		if (error && !(error instanceof StreamUpstreamError)) {
			console.error(`Fetching ${target.url} ahead failed: ${error.message}`);
		}
	}

	#fetchAhead(target: StreamTarget, segmentsAhead: number) {
		const position = this.#positions.get(target.url);

		if (!position) {
			return;
		}

		const ahead = position.targets.slice(position.index + 1, position.index + 1 + segmentsAhead);
		this.#neededAt.delete(target.url);

		// Marked before anything loads, or loading one could drop another further ahead.
		for (const { url } of ahead) {
			if (this.#segments.has(url)) {
				this.#neededAt.set(url, Date.now());
			}
		}

		for (const next of ahead) {
			void this.#loadAhead(next);
		}
	}
}

export const readahead = new Readahead();
