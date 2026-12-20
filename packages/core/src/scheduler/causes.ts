export class Causes {
	readonly #error: Error;

	constructor(error: Error) {
		this.#error = error;
	}

	get described(): Error {
		const error = this.#error;
		const chain = [error];
		let { cause } = error;

		while (cause instanceof Error && !chain.includes(cause)) {
			chain.push(cause);
			({ cause } = cause);
		}

		if (chain.length === 1) {
			return error;
		}

		// graphile-worker stores only the message and stack, so the causes are added to them.
		const described = new Error(
			chain
				.map((link, index) => {
					if (index === 0) {
						return link.message;
					}

					return `Caused by ${link.name}: ${link.message}`;
				})
				.join("\n"),
			{
				cause: error,
			},
		);

		described.stack = chain
			.map((link) => link.stack ?? `${link.name}: ${link.message}`)
			.join("\nCaused by ");

		return described;
	}
}
