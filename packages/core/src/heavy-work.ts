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
	child: Subprocess<Uint8Array | "ignore", "pipe", "pipe">;
	ranMs: number;
	/** When it started, on `performance.now()`'s clock. */
	startedAt: number;
	timedOut: boolean;
	timeoutMs: number;
}

/**
 * Heavy work draws more than the charger delivers, so it may use `drawDown` points of the
 * battery, then waits for a recharge.
 * `null` means there is no battery, and nothing waits.
 */
export const mustWait = (reading: PowerReading | null, waiting: boolean) => {
	/** How far below its recharge point heavy work may run the battery down, in percent. */
	const drawDown = 10;

	if (!reading) {
		return false;
	}

	if (!reading.onMains) {
		return true;
	}

	if (waiting) {
		return reading.capacity < reading.rechargeBelow;
	}

	return reading.capacity < reading.rechargeBelow - drawDown;
};

/**
 * The free memory, in bytes, a heavy command waits for before it starts:
 * whisper.cpp's peak of about 1 GB, and half a gigabyte to spare for the
 * database, the API and whoever streams.
 */
const memoryNeeded = 1.5 * 1024 ** 3;

/**
 * Runs one GPU or CPU heavy command at a time, pausing it when the power can't carry it, so the
 * homelab's battery doesn't run empty.
 * Memory is only checked before the start: a paused command would still hold all of it.
 */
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

	constructor(supplies: PowerSupplies, memory: Memory, checkEveryMs: number) {
		this.#supplies = supplies;
		this.#memory = memory;
		this.#checkEveryMs = checkEveryMs;
	}

	/**
	 * Resolves when `command` exits, whatever its exit code. `timeoutMs` doesn't count pauses or
	 * waits.
	 * @throws {Error} the signal's reason, once it is aborted.
	 */
	async run(
		command: string[],
		options: {
			timeoutMs: number;
			input?: Uint8Array;
			signal?: AbortSignal;
		},
	): Promise<Finished> {
		const { input, signal, timeoutMs } = options;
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

			await this.untilAllowed(signal);

			// Nothing awaits from here until the kill below listens, so an abort
			// either lands before this check or reaches the listener.
			signal?.throwIfAborted();

			const child = Bun.spawn(command, {
				stderr: "pipe",
				stdin: input ?? "ignore",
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

	/**
	 * Wait here before fetching what a command reads, so it doesn't sit waiting for the battery.
	 * @throws {Error} the signal's reason, once it is aborted.
	 */
	async untilAllowed(signal?: AbortSignal): Promise<void> {
		signal?.throwIfAborted();
		await this.#check();
		const hasMemory = await this.#hasMemory();
		signal?.throwIfAborted();

		if (this.#waiting === false && hasMemory) {
			return;
		}

		await wait(this.#checkEveryMs, signal);

		return await this.untilAllowed(signal);
	}

	/**
	 * Whether the machine has {@link memoryNeeded} free, logging when that
	 * changes. A machine whose memory cannot be read counts as having it, so
	 * a reading gone wrong slows nothing down.
	 */
	async #hasMemory() {
		const { data: available, error } = await attempt(this.#memory.available());

		if (error) {
			console.warn(`Could not read the free memory: ${error.message}`);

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

	/**
	 * Checks the power every `checkEveryMs` while a command runs, counts how
	 * long it has run since `since`, and kills it once past its timeout.
	 * Stops once none runs; `#watching` is cleared in the same step that sees
	 * none, so a command started after that starts a new watch.
	 */
	async #watch(since: number): Promise<void> {
		if (!this.#running) {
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

	/**
	 * Reads the battery and, when that changes whether heavy work must wait,
	 * pauses or resumes the running command. A battery that cannot be read
	 * leaves things as they are.
	 */
	async #check() {
		const { data: reading, error } = await attempt(this.#supplies.read());

		if (error) {
			console.warn(`Could not read the battery: ${error.message}`);

			return;
		}

		const waiting = mustWait(reading, this.#waiting ?? true);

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
