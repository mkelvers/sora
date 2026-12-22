import { hour } from "@sora/shared";

class BlockedHosts {
	readonly #until = new Map<string, number>();

	block(host: string, waitMs: number) {
		// The wait is the host's own word, so a mistaken one must not shut it out for days.
		const longestMs = hour;

		this.#until.set(host, Date.now() + Math.min(waitMs, longestMs));
	}

	has(host: string) {
		const until = this.#until.get(host);

		if (until === undefined) {
			return false;
		}

		if (until > Date.now()) {
			return true;
		}

		this.#until.delete(host);

		return false;
	}
}

export const blockedHosts = new BlockedHosts();
