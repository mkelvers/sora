import { lookup as lookupAddresses } from "node:dns/promises";
import type http from "node:http";
import { isIP } from "node:net";

import { attempt, defined } from "@sora/shared";

import { StreamTokenError } from "../../errors";

export class Host {
	readonly #name: string;

	constructor(name: string) {
		this.#name = name;
	}

	get private() {
		const version = isIP(this.#name);

		if (version === 4) {
			return /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|192\.0\.0|198\.1[89]|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|2[3-5]\d)\./u.test(
				this.#name,
			);
		}

		return version === 6 && /^(?:::1?$|f[cd]|fe[89ab]|ff|::ffff:)/iu.test(this.#name);
	}

	get internal() {
		const local =
			this.#name === "localhost" ||
			this.#name.endsWith(".localhost") ||
			this.#name.endsWith(".internal");

		return local || this.private;
	}

	async lookup(
		options: { all?: boolean },
		respond: Parameters<NonNullable<http.RequestOptions["lookup"]>>[2],
	) {
		const { data: addresses, error } = await attempt(
			lookupAddresses(this.#name, {
				...options,
				all: true,
			}),
		);

		if (error) {
			respond(error, []);

			return;
		}

		// The connection uses these very addresses, so DNS rebinding can't steer it.
		if (addresses.some(({ address }) => new Host(address).private)) {
			respond(new StreamTokenError("Stream target is not a public host"), []);

			return;
		}

		if (options.all) {
			respond(null, addresses);

			return;
		}

		respond(null, defined(addresses[0]).address, defined(addresses[0]).family);
	}
}
