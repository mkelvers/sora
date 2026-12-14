import { defined } from "@sora/shared";

/** How another encode of the same picture differs from an {@link Encode}. */
export interface Changes {
	/** Where a time of the encode's picture is in the other; `null` where the other leaves it out. */
	map: (time: number) => number | null;
	/** The share of the other's boundaries cut a frame early or late. */
	jitter?: number;
	/** The share of boundaries the other has no cut at. */
	missing?: number;
	/** The share of segments the other cuts once more, halfway. */
	extra?: number;
}

/** A made-up encode at 25 fps: segments of 1 to 10 s, cut on frames, as scene cuts are. */
export class Encode {
	/** One frame, in seconds. */
	static readonly #frame = 0.04;

	readonly #seed: number;
	readonly #count: number;

	/** The time on the frame nearest to it. */
	static #onFrame(time: number) {
		return Math.round(time / Encode.#frame) * Encode.#frame;
	}

	/**
	 * The same numbers for the same seed, every run.
	 *
	 * @yields {number} A number in [0, 1).
	 */
	static *#random(seed: number): Generator<number, never> {
		let state = seed;

		while (true) {
			state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
			yield state / 2 ** 31;
		}
	}

	constructor(seed: number, count = 300) {
		this.#seed = seed;
		this.#count = count;
	}

	/** Its segment boundaries. */
	get boundaries() {
		const random = Encode.#random(this.#seed);
		const times = [0];

		for (let index = 1; index < this.#count; index += 1) {
			times.push(Encode.#onFrame(defined(times.at(-1)) + 1 + random.next().value * 9));
		}

		return times;
	}

	/** The segment boundaries of another encode of the same picture, ascending and from 0. */
	other({ map, jitter = 0, missing = 0, extra = 0 }: Changes) {
		const random = Encode.#random(this.#seed + 1000);

		const kept = this.boundaries.flatMap((time) => {
			const moved = map(time);
			const dropped = random.next().value < missing;
			const absent = moved === null || moved < 0 || dropped;

			if (absent) {
				return [];
			}

			let nudge = 0;

			if (random.next().value < jitter) {
				nudge = Encode.#frame;
			}

			if (random.next().value < 0.5) {
				nudge = -nudge;
			}

			return [Encode.#onFrame(moved + nudge)];
		});

		const halves = kept.slice(1).flatMap((time, index) => {
			if (random.next().value < extra) {
				return [Encode.#onFrame((time + defined(kept[index])) / 2)];
			}

			return [];
		});

		return [...new Set([0, ...kept, ...halves])].toSorted((left, right) => left - right);
	}
}
