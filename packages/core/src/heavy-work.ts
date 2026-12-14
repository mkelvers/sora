import { attempt, second } from "@sora/shared";
import type { Subprocess } from "bun";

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
	timedOut: boolean;
	timeoutMs: number;
}

/**
 * Whether heavy work must wait, given the battery and whether it waits now.
 * It waits while no charger is connected, and from when the charge falls
 * `drawDown` points below where the firmware starts recharging until it is
 * back there. So heavy work may draw more than the charger delivers by
 * spending a slice of the battery, and never more than that slice. `null`
 * means the machine has no battery, and nothing waits.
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
 * Runs commands that keep the processors or the graphics card busy for
 * minutes, such as upscaling a backdrop (about 20 W on the homelab's
 * graphics card), only while the machine's power can carry them. On a laptop whose charger delivers less than such a command
 * draws, the battery makes up the rest until it is empty and the machine
 * dies. So a command waits to start, and pauses while it runs, whenever
 * {@link mustWait} says so; a paused command keeps its progress and goes on
 * where it stopped.
 *
 * Commands run one at a time, in the order they were asked for: the
 * homelab's graphics card and its 5 GB of memory carry one, and whisper.cpp
 * alone peaks at about 1 GB. One waits for the one before it to exit before
 * it waits for the power. Where there is no battery, commands never pause.
 */
export class HeavyWork {
	readonly #checkEveryMs: number;
	/** The command that runs now. */
	#running: Running | null = null;
	readonly #supplies: PowerSupplies;
	/** Settles once the command asked for last has exited, when the next may start. */
	#turn: Promise<unknown> = Promise.resolve();
	/**
	 * `null` until the battery is first read, which counts as waiting, so a
	 * scheduler started on a drained battery lets it charge first, and the
	 * first reading is logged whichever way it goes.
	 */
	#waiting: boolean | null = null;
	#watching = false;

	constructor(supplies: PowerSupplies, checkEveryMs: number) {
		this.#supplies = supplies;
		this.#checkEveryMs = checkEveryMs;
	}

	/**
	 * Runs `command` once every command asked for before it has exited and the
	 * power allows it, pausing it whenever the power no longer does, and kills
	 * it once it has run for `timeoutMs`, not counting pauses or waits.
	 * Resolves when it exits, whatever its exit code.
	 *
	 * @param input - What the command reads from its standard input; it reads
	 *   nothing when left out.
	 */
	async run(command: string[], timeoutMs: number, input?: Uint8Array): Promise<Finished> {
		const before = this.#turn;
		const { promise: exited, resolve: exit } = Promise.withResolvers<null>();
		this.#turn = exited;

		try {
			await before;
			await this.untilPowered();

			const running: Running = {
				child: Bun.spawn(command, {
					stderr: "pipe",
					stdin: input ?? "ignore",
					stdout: "pipe",
				}),
				ranMs: 0,
				timedOut: false,
				timeoutMs,
			};

			this.#running = running;

			if (!this.#watching) {
				this.#watching = true;
				this.#watch(performance.now());
			}

			const [stdout, stderr, code] = await Promise.all([
				new Response(running.child.stdout).text(),
				new Response(running.child.stderr).text(),
				running.child.exited,
			]);

			return {
				code,
				stderr,
				stdout,
				timedOut: running.timedOut,
			};
		} finally {
			this.#running = null;
			exit(null);
		}
	}

	/**
	 * Settles once heavy work may run, checking the power every
	 * `checkEveryMs` until then. Work that must fetch what a command reads
	 * waits here first, so nothing it fetched sits waiting for the battery.
	 */
	async untilPowered(): Promise<void> {
		await this.#check();

		if (this.#waiting === false) {
			return;
		}

		await Bun.sleep(this.#checkEveryMs);

		return await this.untilPowered();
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

		if (this.#running && this.#waiting === false) {
			this.#running.ranMs += now - since;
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
export const heavyWork = new HeavyWork(new PowerSupplies("/sys/class/power_supply"), 15 * second);
