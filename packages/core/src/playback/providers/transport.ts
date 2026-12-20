import { second } from "@sora/shared";
import type { HttpTransport } from "anime-sdk";

/** The longest a provider's `Retry-After` may make a request wait. */
const maximumWaitSeconds = 10;

/**
 * Security: `anime-sdk`'s default transport builds a `curl` shell command from provider data, so
 * never use it.
 * This one also caps `Retry-After`, which the SDK would otherwise sleep through in full.
 */
export const transport: HttpTransport = {
	async fetch(url, init) {
		const response = await fetch(url, init);
		const retryAfter = response.headers.get("Retry-After");

		if (retryAfter === null) {
			return response;
		}

		let seconds = Number(retryAfter);

		if (Number.isNaN(seconds)) {
			seconds = (Date.parse(retryAfter) - Date.now()) / second;
		}

		if (!(seconds > maximumWaitSeconds)) {
			return response;
		}

		const headers = new Headers(response.headers);
		headers.set("Retry-After", String(maximumWaitSeconds));

		return new Response(response.body, {
			headers,
			status: response.status,
			statusText: response.statusText,
		});
	},
};
