import { expect, test } from "bun:test";

import { sequence } from "@sora/shared";
import { z } from "zod";

import { UpstreamUnavailableError } from "../errors";
import { aniListPriority, connect } from "./client";
import type { Fetch } from "./client";
import { TypedDocumentString } from "./graphql.generated";

class FakeSite {
	/** How many requests it received. */
	received = 0;
	readonly #first: () => Promise<Response>;
	readonly #client;

	constructor(first: () => Promise<Response>) {
		this.#first = first;
		this.#client = connect({
			fetch: this.#answer,
			requestTimeoutMs: 50,
			store: {
				find: async () => {},
				save: async () => {},
			},
		});
	}

	readonly #answer: Fetch = () => {
		this.received += 1;

		if (this.received === 1) {
			return this.#first();
		}

		return Promise.resolve(
			Response.json(
				{
					data: {
						Media: null,
					},
				},
				{
					headers: {
						// Spaces background requests 101 ms apart.
						"x-ratelimit-limit": "60000",
						"x-ratelimit-remaining": "59999",
					},
				},
			),
		);
	};

	async ask(id: number, priority: number) {
		return await aniListPriority.run(priority, () =>
			this.#client.anilist(
				new TypedDocumentString<unknown, { id: number }>(
					"query Media($id: Int!) { Media(id: $id) { id } }",
				),
				{
					id,
				},
				z.unknown(),
				{
					maxAgeMs: 0,
				},
			),
		);
	}
}

const answer = {
	Media: null,
};

test.each([
	["a request", () => Promise.withResolvers<never>().promise],
	["a response body", () => Promise.resolve(new Response(new ReadableStream()))],
])("%s that never settles fails alone, and the next request is sent", async (_what, first) => {
	const site = new FakeSite(first);
	const hung = site.ask(1, 10);
	const next = site.ask(2, 10);

	await expect(hung).rejects.toBeInstanceOf(UpstreamUnavailableError);
	expect(await next).toEqual(answer);
});

test("sends a request made just as the last one waiting is answered", async () => {
	const site = new FakeSite(() => Promise.reject(new Error("down")));
	await expect(site.ask(1, 10)).rejects.toBeInstanceOf(UpstreamUnavailableError);

	const last = site.ask(2, 100);

	// Each rise in priority ends the queue's wait early, which once left it finishing for a while
	// after it had seen nothing left to send.
	await sequence.all(
		Array.from({ length: 90 }, (_, raised) => 99 - raised),
		async (priority) => {
			site.ask(2, priority);
			await Bun.sleep(0);
		},
	);

	await last;
	expect(await site.ask(3, 10)).toEqual(answer);
});
