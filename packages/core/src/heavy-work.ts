import { attempt, second, wait } from "@sora/shared";
import type { Subprocess } from "bun";

import { Memory } from "./memory";
import { PowerSupplies } from "./power-supplies";
import type { PowerReading } from "./power-supplies";

/** How a command run by {@link HeavyWork.run} ended. */
export interface Finished {
	/** The exit code, or 128 plus the signal's number when a signal ended it. */
	code: number;
	stderr: string;
	stdout: string;
	/** Whether it ran longer than its timeout and was killed. */
	timedOut: boolean;
}

/** A command that is running, and how long it has run, not counting pauses. */
interface Running {
	child: Subprocess<"ignore", "pipe", "pipe">;
	ranMs: number;
	/** When it started, on `performance.now()`'s clock. */
	startedAt: number;
	timedOut: boolean;
	timeoutMs: number;
}

export const waitsForPower = (reading: PowerReading | null, waiting: boolean) => {
	/** How far below its recharge point heavy work may run the battery down, in percent. */
	const drawDown = 10;

	if (!reading) {
		return false;
	}

	if (!reading.onMains) {
		return true;
	}

	// Once waiting, it goes on only when the battery is back at its recharge point.
	if (waiting) {
		return reading.capacity < reading.rechargeBelow;
	}

	return reading.capacity < reading.rechargeBelow - drawDown;
};

/**
 * The free memory, in bytes, a heavy command waits for before it starts, which
 * leaves room for the database, the API and whoever streams.
 */
const memoryNeeded = 1.5 * 1024 ** 3;

export class HeavyWork {
	readonly #checkEveryMs: number;
	readonly #memory: Memory;
	/** The command that runs now. */
	#running: Running | null = null;
	readonly #supplies: PowerSupplies;
	/** Settles once the command asked for last has exited, when the next may start. */
	#turn: Promise<unknown> = Promise.resolve();
	/** Whether commands wait for memory now, so a change is logged once. */
	#short = false;
	/**
	 * `null` until the battery is first read, which counts as waiting, so a
	 * scheduler started on a drained battery lets it charge first, and the
	 * first reading is logged whichever way it goes.
	 */
	#waiting: boolean | null = null;
	#watching = false;
	/** How many commands wait for power or memory before they start. */
	#held = 0;

	constructor(supplies: PowerSupplies, memory: Memory, checkEveryMs: number) {
		this.#supplies = supplies;
		this.#memory = memory;
		this.#checkEveryMs = checkEveryMs;
	}

	/** Whether a command waits for power or memory, not started yet or paused, which can take days. */
	get isOnHold(): boolean {
		return this.#held > 0 || (this.#running !== null && this.#waiting !== false);
	}

	async run(
		command: string[],
		options: {
			timeoutMs: number;
			signal?: AbortSignal;
		},
	): Promise<Finished> {
		const { signal, timeoutMs } = options;
		const before = this.#turn;
		const { promise: exited, resolve: exit } = Promise.withResolvers<null>();

		// The next command waits for this one and every one before it, so one
		// given up while it waits lets none start early.
		this.#turn = Promise.all([before, exited]).then(() => null);

		let running: Running | null = null;

		const { promise: abandoned, reject: abandon } = Promise.withResolvers<never>();
		const giveUp = () => abandon(signal?.reason);

		try {
			signal?.addEventListener("abort", giveUp, {
				once: true,
			});

			try {
				signal?.throwIfAborted();
				await Promise.race([before, abandoned]);
			} finally {
				signal?.removeEventListener("abort", giveUp);
			}

			// Memory is only checked here: a paused command would still hold all of it.
			this.#held += 1;

			try {
				await this.#untilAllowed(signal);
			} finally {
				this.#held -= 1;
			}

			// Nothing awaits from here until the kill below listens, so an abort
			// either lands before this check or reaches the listener.
			signal?.throwIfAborted();

			const child = Bun.spawn(command, {
				stderr: "pipe",
				stdin: "ignore",
				stdout: "pipe",
			});

			running = {
				child,
				ranMs: 0,
				startedAt: performance.now(),
				timedOut: false,
				timeoutMs,
			};

			this.#running = running;

			if (!this.#watching) {
				this.#watching = true;
				this.#watch(performance.now());
			}

			const kill = () => child.kill("SIGKILL");
			signal?.addEventListener("abort", kill, {
				once: true,
			});

			const [stdout, stderr, code] = await Promise.all([
				new Response(child.stdout).text(),
				new Response(child.stderr).text(),
				child.exited,
			]).finally(() => {
				signal?.removeEventListener("abort", kill);
			});

			signal?.throwIfAborted();

			return {
				code,
				stderr,
				stdout,
				timedOut: running.timedOut,
			};
		} finally {
			if (running && this.#running === running) {
				this.#running = null;
			}

			exit(null);
		}
	}

	async #untilAllowed(signal?: AbortSignal): Promise<void> {
		signal?.throwIfAborted();
		await this.#check();
		const hasMemory = await this.#hasMemory();
		signal?.throwIfAborted();

		if (this.#waiting === false && hasMemory) {
			return;
		}

		await wait(this.#checkEveryMs, signal);

		return await this.#untilAllowed(signal);
	}

	async #hasMemory() {
		const { data: available, error } = await attempt(this.#memory.available());

		if (error) {
			console.warn(`Could not read the free memory: ${error.message}`);

			// A failed reading must not hold up work.
			return true;
		}

		if (available === null) {
			return true;
		}

		const short = available < memoryNeeded;
		const megabytes = Math.round(available / 1024 ** 2);

		if (short && !this.#short) {
			console.info(
				`Heavy work waits: ${megabytes} MB of memory free, starts at ${Math.round(memoryNeeded / 1024 ** 2)} MB`,
			);
		} else if (!short && this.#short) {
			console.info(`Heavy work goes on: ${megabytes} MB of memory free`);
		}

		this.#short = short;

		return !short;
	}

	async #watch(since: number): Promise<void> {
		if (!this.#running) {
			// Cleared in the same step that sees none, so the next command starts a new watch.
			this.#watching = false;

			return;
		}

		await Bun.sleep(this.#checkEveryMs);

		const now = performance.now();

		// A command that started after the last check ran only since it started.
		if (this.#running && this.#waiting === false) {
			this.#running.ranMs += now - Math.max(since, this.#running.startedAt);
		}

		await this.#check();

		const running = this.#running;
		const isOverdue = running && running.ranMs > running.timeoutMs && !running.timedOut;

		if (running && isOverdue) {
			running.timedOut = true;
			running.child.kill("SIGKILL");
		}

		return await this.#watch(now);
	}

	async #check() {
		const { data: reading, error } = await attempt(this.#supplies.read());

		if (error) {
			console.warn(`Could not read the battery: ${error.message}`);

			return;
		}

		const waiting = waitsForPower(reading, this.#waiting ?? true);

		if (waiting === this.#waiting) {
			return;
		}

		this.#waiting = waiting;

		if (waiting) {
			this.#running?.child.kill("SIGSTOP");
		} else {
			this.#running?.child.kill("SIGCONT");
		}

		if (!reading) {
			return;
		}

		if (!waiting) {
			console.info(`Heavy work goes on: battery at ${reading.capacity}%`);
		} else if (reading.onMains) {
			console.info(
				`Heavy work waits: battery at ${reading.capacity}%, goes on at ${reading.rechargeBelow}%`,
			);
		} else {
			console.info("Heavy work waits: no charger connected");
		}
	}
}

/** The one runner every heavy command goes through, so they share one view of the battery. */
export const heavyWork = new HeavyWork(
	new PowerSupplies("/sys/class/power_supply"),
	new Memory("/proc/meminfo"),
	15 * second,
);
