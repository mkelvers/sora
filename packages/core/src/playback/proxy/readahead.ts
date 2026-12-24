import { attempt, minute } from "@sora/shared";

import { Download } from "./download";
import type { Segment } from "./download";
import { MediaPlaylist } from "./media-playlist";
import type { StreamTarget } from "./token";
import { StreamUpstreamError } from "./upstream-error";

/** Segments kept in memory, oldest dropped first. */
const cacheBudgetBytes = 256 * 1024 * 1024;

interface Position {
	playlist: MediaPlaylist;
	index: number;
}

/** Someone watching a playlist, as of the last segment they read. */
interface Viewer extends Position {
	/** The segments they reach next, without those that failed to load. */
	ahead: StreamTarget[];
	/** How many segments past `index` their next read may be. */
	reach: number;
	readAt: number;
}

export class Readahead {
	readonly #positions = new Map<string, Position>();
	readonly #segments = new Map<string, Promise<Segment>>();
	readonly #sizes = new Map<string, number>();
	readonly #viewers = new Set<Viewer>();
	/** Segments being fetched ahead, by the playlist they are from. */
	readonly #loadingAhead = new Map<string, MediaPlaylist>();
	#cachedBytes = 0;

	remember(targets: StreamTarget[]) {
		/** Playlists whose segment order is remembered, oldest dropped first. */
		const rememberedSegments = 20_000;

		const [first] = targets;

		if (!first) {
			return;
		}

		const playlist = this.#positions.get(first.url)?.playlist ?? new MediaPlaylist();
		playlist.targets = targets;

		for (const [index, target] of targets.entries()) {
			this.#positions.delete(target.url);
			this.#positions.set(target.url, {
				index,
				playlist,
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
		this.#viewers.add({
			ahead: targets,
			index: -1,
			playlist: new MediaPlaylist(),
			reach: 0,
			readAt: Date.now(),
		});

		this.#fill();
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
		this.#follow(target, segmentsAhead);

		return await segment;
	}

	#follow(target: StreamTarget, segmentsAhead: number) {
		const position = this.#positions.get(target.url);

		if (!position) {
			return;
		}

		const { index, playlist } = position;

		// Two people can watch the same episode, so only whoever was right behind this moves on.
		const [reader] = [...this.#viewers]
			.filter(
				(viewer) =>
					viewer.playlist === playlist &&
					viewer.index <= index &&
					index <= viewer.index + viewer.reach,
			)
			.toSorted((left, right) => right.index - left.index);

		if (reader) {
			this.#viewers.delete(reader);
		}

		this.#viewers.add({
			ahead: playlist.targets.slice(index + 1, index + 1 + segmentsAhead),
			index,
			playlist,
			reach: segmentsAhead,
			readAt: Date.now(),
		});

		this.#fill();
	}

	#makeRoom(incomingBytes: number, needed: Set<string>) {
		let bytes = this.#cachedBytes + incomingBytes;

		for (const playlist of this.#loadingAhead.values()) {
			bytes += playlist.expectedBytes;
		}

		for (const [url, size] of this.#sizes) {
			if (bytes <= cacheBudgetBytes) {
				break;
			}

			if (needed.has(url)) {
				continue;
			}

			this.#segments.delete(url);
			this.#sizes.delete(url);
			this.#cachedBytes -= size;
			bytes -= size;
		}

		return bytes <= cacheBudgetBytes;
	}

	#fill() {
		/** Viewers read a segment every few seconds, so by then they left, paused or skipped. */
		const abandonedAfter = minute;

		for (const viewer of this.#viewers) {
			if (Date.now() - viewer.readAt >= abandonedAfter) {
				this.#viewers.delete(viewer);
			}
		}

		const upcoming = [...this.#viewers].flatMap(({ ahead, playlist }) =>
			ahead.map((target, distance) => ({
				distance,
				playlist,
				target,
			})),
		);

		const needed = new Set(upcoming.map(({ target }) => target.url));
		this.#makeRoom(0, needed);

		// Nearest first, so viewers share the room evenly.
		for (const { playlist, target } of upcoming.toSorted(
			(left, right) => left.distance - right.distance,
		)) {
			if (this.#segments.has(target.url)) {
				continue;
			}

			if (!this.#makeRoom(playlist.expectedBytes, needed)) {
				break;
			}

			this.#loadingAhead.set(target.url, playlist);
			void this.#load(target);
		}
	}

	#load(target: StreamTarget) {
		const cached = this.#segments.get(target.url);

		if (cached) {
			const size = this.#sizes.get(target.url);

			// Moved to the end, where what was used last is dropped last.
			if (size !== undefined) {
				this.#sizes.delete(target.url);
				this.#sizes.set(target.url, size);
			}

			return cached;
		}

		const pending = new Download(target).segment();
		this.#segments.set(target.url, pending);
		attempt(this.#track(target, pending));

		return pending;
	}

	async #track(target: StreamTarget, pending: Promise<Segment>) {
		const { data: segment, error } = await attempt(pending);
		const wasAhead = this.#loadingAhead.delete(target.url);

		if (error) {
			this.#segments.delete(target.url);

			// Otherwise every arrival would ask the failing host again.
			for (const viewer of this.#viewers) {
				viewer.ahead = viewer.ahead.filter(({ url }) => url !== target.url);
			}

			const unexpected = wasAhead && !(error instanceof StreamUpstreamError);

			if (unexpected) {
				console.error(`Fetching ${target.url} ahead failed: ${error.message}`);
			}

			return;
		}

		const size = segment.bytes.byteLength;
		this.#sizes.set(target.url, size);
		this.#cachedBytes += size;
		this.#positions.get(target.url)?.playlist.arrived(size);
		this.#fill();
	}
}

export const readahead = new Readahead();
