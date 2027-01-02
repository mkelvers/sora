import { minute } from "@sora/shared";

export interface OccupancyLimits {
	concurrency: number;
	/** Whether the jobs wait for something that may take any time, such as the battery. */
	isOnHold?: () => boolean;
	/** How long every slot may stay taken without a job ending. */
	stuckAfterMs: number;
}

export class Occupancy {
	readonly #limits: OccupancyLimits;
	/** The task of each job running now, by job ID. */
	readonly #running = new Map<string, string>();
	/** When a job last started, or the pool did, in `performance.now()` milliseconds. */
	#startedAt: number;

	constructor(limits: OccupancyLimits, now: number) {
		this.#limits = limits;
		this.#startedAt = now;
	}

	start(id: string, task: string, now: number) {
		this.#running.set(id, task);
		this.#startedAt = now;
	}

	end(id: string) {
		this.#running.delete(id);
	}

	get isFull(): boolean {
		return this.#running.size >= this.#limits.concurrency;
	}

	sinceStart(now: number): number {
		return now - this.#startedAt;
	}

	stuck(now: number): string | null {
		if (this.#limits.isOnHold?.()) {
			// Time on hold does not count, and the jobs get the whole limit again afterwards.
			this.#startedAt = now;

			return null;
		}

		// A full pool last changed when a job took its last slot: one that ended since would have
		// left a slot free.
		if (!this.isFull || this.sinceStart(now) <= this.#limits.stuckAfterMs) {
			return null;
		}

		const jobs = [...this.#running].map(([id, task]) => `${task} ${id}`).join(", ");

		return `has ended no job for ${this.#limits.stuckAfterMs / minute} minutes with every slot taken: ${jobs}`;
	}
}
