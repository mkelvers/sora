import { minute } from "@sora/shared";

import type { EpisodeAddress } from "./address";

interface Prepared<TStream> {
	readonly failed: boolean;
	take: (url: string, start: number) => TStream | undefined;
	stop: () => void;
}

export class Preparations<TStream> {
	readonly #begin: (address: EpisodeAddress) => Prepared<TStream>;
	readonly #episodes = new Map<
		string,
		{
			address: EpisodeAddress;
			prepared: Prepared<TStream>;
			expiry: ReturnType<typeof setTimeout>;
		}
	>();

	#begun: number[] = [];

	constructor(begin: (address: EpisodeAddress) => Prepared<TStream>) {
		this.#begin = begin;
	}

	static get #saving() {
		return (
			"connection" in navigator &&
			navigator.connection instanceof Object &&
			"saveData" in navigator.connection &&
			navigator.connection.saveData === true
		);
	}

	static #key({ seriesId, episode }: EpisodeAddress) {
		return `${seriesId}/${episode}`;
	}

	prepare(address: EpisodeAddress) {
		const mostKept = 3;
		const keptFor = 10 * minute;
		const mostPerMinute = 20;

		if (Preparations.#saving) {
			return;
		}

		const key = Preparations.#key(address);
		const known = this.#episodes.get(key);

		if (known && !known.prepared.failed) {
			this.#episodes.delete(key);
			this.#episodes.set(key, known);

			return;
		}

		const now = Date.now();
		this.#begun = this.#begun.filter((at) => now - at < minute);

		if (this.#begun.length >= mostPerMinute) {
			return;
		}

		this.#begun.push(now);
		this.#drop(key);
		this.#episodes.set(key, {
			address,
			expiry: setTimeout(() => this.#drop(key), keptFor),
			prepared: this.#begin(address),
		});

		for (const oldest of this.#episodes.keys()) {
			if (this.#episodes.size <= mostKept) {
				break;
			}

			this.#drop(oldest);
		}
	}

	renew(address: EpisodeAddress) {
		for (const [key, { address: other }] of this.#episodes) {
			if (other.seriesId === address.seriesId) {
				this.#drop(key);
			}
		}

		this.prepare(address);
	}

	take(address: EpisodeAddress, url: string, start: number) {
		const key = Preparations.#key(address);
		const known = this.#episodes.get(key);

		if (!known) {
			return;
		}

		const stream = known.prepared.take(url, start);
		this.#forget(key, known.expiry);

		return stream;
	}

	#drop(key: string) {
		const known = this.#episodes.get(key);

		if (known) {
			known.prepared.stop();
			this.#forget(key, known.expiry);
		}
	}

	#forget(key: string, expiry: ReturnType<typeof setTimeout>) {
		clearTimeout(expiry);
		this.#episodes.delete(key);
	}
}
