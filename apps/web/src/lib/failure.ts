import type { ActionResult } from "$app/forms";

const causes = {
	gone: {
		next: "Reload the page.",
		reason: "It no longer exists.",
	},
	offline: {
		next: "try again.",
		reason: "You're offline. Reconnect and",
	},
	server: {
		next: "Try again.",
		reason: "Sora's server had a problem.",
	},
	signedOut: {
		next: "Sign in again.",
		reason: "You've been signed out.",
	},
	tooFast: {
		next: "try again.",
		reason: "You're doing that too fast. Wait a minute and",
	},
	unreachable: {
		next: "Try again in a minute.",
		reason: "Sora can't be reached.",
	},
} as const;

export const unanswered = (status: number) => {
	const byProxy = status >= 502 && status <= 504;
	const byCloudflare = status >= 520 && status <= 530;

	return byProxy || byCloudflare;
};

export class Failure {
	readonly cause: keyof typeof causes;
	readonly next: string;
	readonly message: string;

	constructor(failed: string, status: number | null) {
		this.cause = Failure.#causeOf(status);
		this.next = causes[this.cause].next;
		this.message = `${failed} ${causes[this.cause].reason}`;
	}

	static ofForm(
		failed: string,
		result: Extract<
			ActionResult,
			{
				type: "error";
			}
		>,
	) {
		if (result.status === undefined && result.error.status === 500) {
			return new Failure(failed, null);
		}

		return new Failure(failed, result.error.status);
	}

	static #causeOf(status: number | null): keyof typeof causes {
		if (status === null && !navigator.onLine) {
			return "offline";
		}

		if (status === null || unanswered(status)) {
			return "unreachable";
		}

		if (status === 401) {
			return "signedOut";
		}

		if (status === 403 || status === 404) {
			return "gone";
		}

		if (status === 429) {
			return "tooFast";
		}

		return "server";
	}

	get sentence() {
		return `${this.message} ${this.next}`;
	}
}
