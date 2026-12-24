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

/** A segment on its way from its host. */
interface Loading {
	playlist: MediaPlaylist | undefined;
	host: string;
	/** What it takes up in memory, or `undefined` until its host answers. */
	bytes: number | undefined;
	/** Whether a viewer is waiting for it, rather than it being loaded ahead. */
	awaited: boolean;
	controller: AbortController;
}

export class Readahead {
	readonly #positions = new Map<string, Position>();
	readonly #segments = new Map<string, Promise<Segment>>();
	readonly #sizes = new Map<string, number>();
	readonly #viewers = new Set<Viewer>();
	readonly #loading = new Map<string, Loading>();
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

		const segment = this.#load(target, true);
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

		for (const [url, loading] of this.#loading) {
			bytes += loading.bytes ?? loading.playlist?.expectedBytes(url) ?? 0;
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

	#cancelFarthest(upcoming: StreamTarget[]) {
		let bytes = this.#cachedBytes;

		for (const loading of this.#loading.values()) {
			bytes += loading.bytes ?? 0;
		}

		const wanted = new Set(upcoming.map(({ url }) => url));
		const unwanted = [...this.#loading.keys()].filter((url) => !wanted.has(url));

		for (const url of [...unwanted, ...[...wanted].toReversed()]) {
			if (bytes <= cacheBudgetBytes) {
				break;
			}

			const loading = this.#loading.get(url);

			if (!loading?.bytes || loading.awaited) {
				continue;
			}

			// Its size is kept, so it is only asked for again once that fits.
			loading.playlist?.learn(url, loading.bytes);
			bytes -= loading.bytes;
			this.#loading.delete(url);
			this.#segments.delete(url);
			loading.controller.abort();
		}
	}

	#fill() {
		/** Viewers read a segment every few seconds, so by then they left, paused or skipped. */
		const abandonedAfter = minute;

		/** Hosts may refuse more at once, however many viewers they serve. */
		const mostPerHost = 32;

		for (const viewer of this.#viewers) {
			if (Date.now() - viewer.readAt >= abandonedAfter) {
				this.#viewers.delete(viewer);
			}
		}

		// Nearest first, so viewers share the room evenly.
		const upcoming = [...this.#viewers]
			.flatMap(({ ahead }) => [...ahead.entries()])
			.toSorted(([left], [right]) => left - right)
			.map(([, target]) => target);

		const needed = new Set(upcoming.map(({ url }) => url));
		this.#makeRoom(0, needed);
		this.#cancelFarthest(upcoming);

		const perHost = new Map<string, number>();

		for (const { awaited, host } of this.#loading.values()) {
			perHost.set(host, (perHost.get(host) ?? 0) + Number(!awaited));
		}

		for (const target of upcoming) {
			const { host } = new URL(target.url);
			const loading = perHost.get(host) ?? 0;

			if (this.#segments.has(target.url) || loading >= mostPerHost) {
				continue;
			}

			const playlist = this.#positions.get(target.url)?.playlist ?? new MediaPlaylist();

			if (!this.#makeRoom(playlist.expectedBytes(target.url), needed)) {
				break;
			}

			perHost.set(host, loading + 1);
			void this.#load(target, false);
		}
	}

	#load(target: StreamTarget, awaited: boolean) {
		const { url } = target;
		const cached = this.#segments.get(url);

		if (cached) {
			const size = this.#sizes.get(url);
			const underway = this.#loading.get(url);

			// Moved to the end, where what was used last is dropped last.
			if (size !== undefined) {
				this.#sizes.delete(url);
				this.#sizes.set(url, size);
			}

			if (underway) {
				underway.awaited ||= awaited;
			}

			return cached;
		}

		const loading: Loading = {
			awaited,
			bytes: undefined,
			controller: new AbortController(),
			host: new URL(url).host,
			playlist: this.#positions.get(url)?.playlist,
		};

		this.#loading.set(url, loading);

		const pending = new Download(target).segment(loading.controller.signal, (mostBytes) => {
			loading.bytes = mostBytes;
			this.#fill();
		});

		this.#segments.set(url, pending);
		attempt(this.#track(target, pending, loading));

		return pending;
	}

	async #track(target: StreamTarget, pending: Promise<Segment>, loading: Loading) {
		const { data: segment, error } = await attempt(pending);

		// Cancelled to make room, and perhaps already being loaded again.
		if (this.#loading.get(target.url) !== loading) {
			return;
		}

		this.#loading.delete(target.url);

		if (error) {
			this.#segments.delete(target.url);

			// Otherwise every arrival would ask the failing host again.
			for (const viewer of this.#viewers) {
				viewer.ahead = viewer.ahead.filter(({ url }) => url !== target.url);
			}

			const unexpected = !loading.awaited && !(error instanceof StreamUpstreamError);

			if (unexpected) {
				console.error(`Fetching ${target.url} ahead failed: ${error.message}`);
			}

			return;
		}

		const size = segment.bytes.byteLength;
		this.#sizes.set(target.url, size);
		this.#cachedBytes += size;
		loading.playlist?.learn(target.url, size);
		this.#fill();
	}
}

export const readahead = new Readahead();
