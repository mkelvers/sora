import { attempt, hour, minute, wait } from "@sora/shared";

/** A worker that can be stopped once started, as graphile-worker's `Runner` can. */
interface Stoppable {
	stop: () => Promise<void>;
}

/**
 * Retries a failed test, up to an hour apart, since the graphics driver may not be ready at
 * boot.
 * `null` when `binary` is not set, which turns the work off, or `signal` was aborted. Never
 * rejects.
 */
export const startTested = async <Worker extends Stoppable>(options: {
	name: string;
	binary: string | null;
	test: (signal: AbortSignal) => Promise<void>;
	start: () => Promise<Worker>;
	signal: AbortSignal;
	retryMs?: number;
	pause?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<Worker | null> => {
	const { binary, name, signal, start, test, retryMs = 10 * minute, pause = wait } = options;

	if (!binary) {
		console.info(`The ${name} worker does not run here: its binary is not set`);

		return null;
	}

	const { error: untested } = await attempt(test(signal));

	if (signal.aborted) {
		return null;
	}

	if (untested) {
		console.error(
			`The ${name} worker does not start yet, trying again in ${retryMs / minute} minutes (an empty binary turns it off): ${untested.message}`,
		);
	} else {
		const started = await attempt(start());

		// A worker that started as the scheduler stopped stops with it; one
		// that failed to start then is not tried again.
		if (signal.aborted) {
			if (!started.error) {
				const stopped = await attempt(started.data.stop());

				if (stopped.error) {
					console.error(`The ${name} worker did not stop: ${stopped.error.message}`);
				}
			}

			return null;
		}

		if (!started.error) {
			return started.data;
		}

		console.error(
			`The ${name} worker could not start, trying again in ${retryMs / minute} minutes: ${started.error.message}`,
		);
	}

	const waited = await attempt(pause(retryMs, signal));

	if (signal.aborted) {
		return null;
	}

	if (waited.error) {
		console.error(`The ${name} worker stopped waiting to start: ${waited.error.message}`);

		return null;
	}

	return await startTested({
		...options,
		retryMs: Math.min(retryMs * 2, hour),
	});
};
