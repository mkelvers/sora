export const second = 1000;
export const minute = 60 * second;
export const hour = 60 * minute;
export const day = 24 * hour;

/** Milliseconds, from seconds or an HTTP date. `null` when absent or unreadable. */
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

export const formatRetryAfter = (milliseconds: number) => String(Math.ceil(milliseconds / second));

/** Like `Bun.sleep`, but `signal` can end it, rejecting with the signal's reason. */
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
