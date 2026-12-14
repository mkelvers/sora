/** Durations in milliseconds, for cache lifetimes and timeouts. */
export const second = 1000;
export const minute = 60 * second;
export const hour = 60 * minute;
export const day = 24 * hour;

/**
 * How long a `Retry-After` header asks to wait, in milliseconds, whether it
 * holds seconds or an HTTP date. `null` when it is absent or unreadable.
 */
export const parseRetryAfter = (header: string | null, now = Date.now()) => {
	if (header === null || header.trim() === "") {
		return null;
	}

	const seconds = Number(header);

	if (Number.isFinite(seconds)) {
		if (seconds >= 0) {
			return seconds * second;
		}

		return null;
	}

	const date = new Date(header).getTime();

	if (Number.isNaN(date)) {
		return null;
	}

	return Math.max(0, date - now);
};

/** The `Retry-After` value for a wait in milliseconds: whole seconds, rounded up. */
export const formatRetryAfter = (milliseconds: number) => String(Math.ceil(milliseconds / second));

/**
 * Settles after `ms`, or rejects with `signal`'s reason once it is aborted,
 * at once when it already is. The timer and the listener are removed either
 * way, so a long-lived signal gathers no listeners. Unlike `Bun.sleep`, the
 * wait can be given up; unlike Node's `setTimeout` from `timers/promises`,
 * it rejects with the reason the caller aborted with.
 */
export const wait = async (ms: number, signal?: AbortSignal) => {
	signal?.throwIfAborted();

	const { promise, reject, resolve } = Promise.withResolvers<null>();
	const stop = () => reject(signal?.reason);
	const timer = setTimeout(() => resolve(null), ms);

	signal?.addEventListener("abort", stop, {
		once: true,
	});

	try {
		await promise;
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", stop);
	}
};
