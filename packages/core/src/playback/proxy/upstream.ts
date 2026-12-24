import { attempt, defined, second, sequence } from "@sora/shared";
import type { Attempt } from "@sora/shared";

import { Hops } from "./hops";
import type { Upstream, UpstreamBytes } from "./hops";
import type { StreamTarget } from "./token";
import { StreamUpstreamError } from "./upstream-error";

const defaultTimeoutMs = 15 * second;

/** Segments arrive at about the stream's bitrate from a cold host, so they get longer. */
const segmentTimeoutMs = 45 * second;

/**
 * The most a subtitle file may hold when it is served or heard against, rather
 * than only looked at before playback starts. Animated signs make some 73 MB
 * once decompressed, from 33 kB sent; see `WithoutDrawings`.
 */
export const largestSubtitleBytes = 128 * 1024 * 1024;

/** How long a host may go without answering before the next candidate also starts. */
const hedgeDelayMs = 1.5 * second;

export const fetchTarget = async (
	target: StreamTarget,
	range: string | null,
	signal?: AbortSignal,
): Promise<Upstream> => {
	const headers = new Headers(target.headers);

	if (range) {
		headers.set("Range", range);
	}

	let timeoutMs = defaultTimeoutMs;

	if (target.kind === "segment") {
		timeoutMs = segmentTimeoutMs;
	}

	// A font host throttles hard, and the subtitles it also serves must not be shut out with it.
	let throttled: ConstructorParameters<typeof Hops>[3];

	if (target.kind === "font") {
		throttled = {
			blocks: false,
			retries: 1,
		};
	}

	const hops = new Hops(headers, timeoutMs, signal, throttled);
	const primary = await attempt(hops.follow(target.url), StreamUpstreamError);

	if (!primary.error) {
		return primary.data;
	}

	const fallback = await sequence.first(target.mirrors, async (mirror) => {
		const result = await attempt(hops.follow(mirror), StreamUpstreamError);

		if (result.error) {
			return;
		}

		return result.data;
	});

	if (fallback) {
		return fallback;
	}

	// The primary host's failure is the one worth reporting.
	throw primary.error;
};

export const readTarget = async (
	target: StreamTarget,
	signal?: AbortSignal,
	maximumBytes?: number,
	/** Told the most the body can hold once a host answers, before it is read. */
	announced?: (mostBytes: number) => void,
): Promise<UpstreamBytes> => {
	/**
	 * How long a host that answered may go without sending a byte of a segment
	 * before the next candidate also starts. A host that keeps sending, however
	 * slowly, is left to finish.
	 */
	const segmentStallMs = 4 * second;

	const candidates = [target.url, ...target.mirrors];
	const headers = new Headers(target.headers);
	let timeoutMs = defaultTimeoutMs;
	let bodyHedgeMs = hedgeDelayMs;

	if (target.kind === "segment" || maximumBytes !== undefined) {
		timeoutMs = segmentTimeoutMs;
		bodyHedgeMs = segmentStallMs;
	}

	const losers = new AbortController();
	const watched = [losers.signal];

	if (signal) {
		watched.unshift(signal);
	}

	const cancelled = AbortSignal.any(watched);
	const hops = new Hops(headers, timeoutMs, cancelled);

	// Some hosts stall without failing, so a second candidate starts while the first still
	// runs.
	const { promise, resolve, reject } = Promise.withResolvers<UpstreamBytes>();
	let launched = 0;
	let failed = 0;
	let settled = false;
	let hedge: ReturnType<typeof setTimeout> | undefined;
	let primaryFailure: unknown;

	const settle = async (read: Promise<Attempt<UpstreamBytes>>, retry: () => void) => {
		const { data, error } = await read;

		if (settled) {
			return;
		}

		if (!error) {
			settled = true;
			clearTimeout(hedge);
			losers.abort();
			resolve(data);

			return;
		}

		if (!(error instanceof StreamUpstreamError)) {
			settled = true;
			clearTimeout(hedge);
			losers.abort();
			reject(error);

			return;
		}

		primaryFailure ??= error;
		failed += 1;

		if (failed === candidates.length) {
			settled = true;
			clearTimeout(hedge);
			reject(primaryFailure);

			return;
		}

		retry();
	};

	const launch = () => {
		clearTimeout(hedge);

		if (settled || launched >= candidates.length) {
			return;
		}

		const candidate = defined(candidates[launched]);
		launched += 1;
		const position = launched;
		hedge = setTimeout(launch, hedgeDelayMs);

		const answered = (mostBytes?: number) => {
			if (mostBytes !== undefined) {
				announced?.(mostBytes);
			}

			if (!settled && position === launched) {
				clearTimeout(hedge);
				hedge = setTimeout(launch, bodyHedgeMs);
			}
		};

		void settle(attempt(hops.read(candidate, target.kind, answered, maximumBytes)), launch);
	};

	launch();

	return await promise;
};

export const playlistHostMirrors = (
	url: string,
	playlistUrl: string,
	playlistMirrors: readonly string[],
) => {
	const child = new URL(url);

	// Shard hosts are often unreachable or blocked while every host that serves the playlist
	// serves the same paths.
	const origins = new Set(
		[playlistUrl, ...playlistMirrors].map((playlist) => new URL(playlist).origin),
	);

	origins.delete(child.origin);

	return [...origins].map((origin) =>
		new URL(`${child.pathname}${child.search}`, origin).toString(),
	);
};
