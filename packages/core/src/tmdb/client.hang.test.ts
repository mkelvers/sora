import { expect, test } from "bun:test";

import { z } from "zod";

import { UpstreamUnavailableError } from "../errors";
import { connect } from "./client";

test("a request that never settles fails, and the next one for the same URL is sent", async () => {
	let received = 0;

	const { tmdb } = connect({
		fetch: () => {
			received += 1;

			if (received === 1) {
				return Promise.withResolvers<never>().promise;
			}

			return Promise.resolve(
				Response.json({
					id: 1,
				}),
			);
		},
		requestTimeoutMs: 50,
		store: {
			find: async () => {},
			save: async () => {},
		},
	});

	const ask = () =>
		tmdb("/movie/1", {}, z.object({ id: z.number() }), {
			maxAgeMs: 0,
		});

	await expect(ask()).rejects.toBeInstanceOf(UpstreamUnavailableError);
	expect(await ask()).toEqual({
		id: 1,
	});
});
