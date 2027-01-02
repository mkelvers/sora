import { expect, test } from "bun:test";
import { EventEmitterAsyncResource } from "node:events";

import type { Runner, RunnerOptions } from "graphile-worker";

import { pools } from "./pools";

/** Stands in for a graphile-worker pool, which needs a database. */
class FakePool {
	readonly #events = new EventEmitterAsyncResource({
		name: "FakePool",
	});
	#jobs = 0;
	/** The options the pool was started with. */
	options: RunnerOptions = {};

	readonly start = (options: RunnerOptions): Promise<Runner> => {
		this.options = options;

		return Promise.resolve({
			addJob: () => Promise.reject(new Error("The test starts its jobs itself")),
			events: this.#events,
			kill: () => Promise.resolve(),
			promise: Promise.withResolvers<never>().promise,
			stop: () => Promise.resolve(),
			[Symbol.asyncDispose]: () => Promise.resolve(),
		});
	};

	async work(task: Promise<unknown>) {
		this.#jobs += 1;

		const job = {
			id: String(this.#jobs),
			task_identifier: "store-series",
		};

		this.#events.emit("job:start", {
			job,
		});
		await task;
		this.#events.emit("job:complete", {
			job,
		});
	}
}

test("stops the scheduler once jobs that never settle hold every slot, even without a database", async () => {
	const fake = new FakePool();
	const { promise: never } = Promise.withResolvers<never>();

	const watched = pools.watch({
		heartbeatMs: 50,
		start: fake.start,
	});

	await watched.run("main", {
		concurrency: 2,
		stuckAfterMs: 200,
		taskList: {},
	});

	// graphile-worker warns about options it does not know.
	expect(Object.keys(fake.options)).toEqual(["concurrency", "taskList"]);

	// One slot hangs and the other still ends jobs, so nothing stops.
	fake.work(never);
	await fake.work(Bun.sleep(150));
	await fake.work(Bun.sleep(150));

	fake.work(never);
	await expect(watched.stalled).rejects.toThrow(
		"with every slot taken: store-series 1, store-series 4",
	);
	await watched.stop();
});
