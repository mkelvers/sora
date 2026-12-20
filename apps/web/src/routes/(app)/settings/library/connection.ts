import { browser } from "$app/env";
import { attempt } from "@sora/shared";
import { z } from "zod";

const PendingSchema = z.object({
	source: z.enum(["anilist_account", "myanimelist_account"]),
	state: z.string(),
	verifier: z.string(),
});

type Pending = z.infer<typeof PendingSchema>;

export type AccountSource = Pending["source"];

const popupStatePrefix = "popup-";

export const startedInPopup = (search: string) =>
	new URLSearchParams(search).get("state")?.startsWith(popupStatePrefix) === true;

export const handoverKey = "sora:import-return";

const storageKey = "sora:import-connection";

class Secret {
	readonly #bytes: Uint8Array;

	constructor(length: number) {
		this.#bytes = crypto.getRandomValues(new Uint8Array(length));
	}

	get hex() {
		return [...this.#bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
	}
}

/** `verifier` is also the code challenge, since MyAnimeList only supports the plain method. */
export const begin = (source: AccountSource, inPopup: boolean) => {
	let prefix = "";

	if (inPopup) {
		prefix = popupStatePrefix;
	}

	const pending: Pending = {
		source,
		state: `${prefix}${new Secret(16).hex}`,
		verifier: new Secret(32).hex,
	};

	attempt(() => sessionStorage.setItem(storageKey, JSON.stringify(pending)), DOMException);

	return {
		challenge: pending.verifier,
		state: pending.state,
	};
};

export type Returned =
	| {
			kind: "agreed";
			source: AccountSource;
			code: string;
			verifier: string;
	  }
	| { kind: "refused" }
	| { kind: "unknown" };

/**
 * `unknown` when this browser didn't start the connection or `state` doesn't match.
 * A site that sends no `state` back is trusted only for a connection started in this tab.
 */
export const returnedFrom = (search: string): Returned | null => {
	const params = new URLSearchParams(search);
	const code = params.get("code");
	const refused = params.has("error");

	if (!code && !refused) {
		return null;
	}

	let pending: Pending | null = null;

	if (browser) {
		const { data } = attempt(
			() => JSON.parse(sessionStorage.getItem(storageKey) ?? "null"),
			DOMException,
			SyntaxError,
		);

		const parsed = PendingSchema.nullable().safeParse(data);

		if (parsed.success) {
			pending = parsed.data;
		}
	}

	attempt(() => sessionStorage.removeItem(storageKey), DOMException);

	if (!pending) {
		return { kind: "unknown" };
	}

	if (refused) {
		return { kind: "refused" };
	}

	const state = params.get("state");

	const rejected = !code || (state !== null && state !== pending.state);

	if (rejected) {
		return { kind: "unknown" };
	}

	return {
		code,
		kind: "agreed",
		source: pending.source,
		verifier: pending.verifier,
	};
};
