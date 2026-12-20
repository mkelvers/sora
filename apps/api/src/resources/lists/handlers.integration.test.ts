import { beforeAll, describe, expect, test } from "bun:test";

import { auth, profiles } from "@sora/core/auth";
import { ListSchema } from "@sora/core/models/library";
import { Hono } from "hono";

import { onFailure } from "../../errors";
import { envelope } from "../../openapi/envelope";
import { EmptyMeta } from "../../openapi/schemas";
import { v1 } from "../../v1";

describe("lists over HTTP", () => {
	const routes = new Hono().route("/v1", v1).onError(onFailure);
	const username = "lists_http_test";
	const password = "test-fixture-password";
	const createdBody = envelope(ListSchema, EmptyMeta);
	let cookie = "";
	let base = "";

	const send = (
		method: string,
		path: string,
		body?: {
			name: string;
		},
	) =>
		routes.request(`http://localhost${base}${path}`, {
			body: JSON.stringify(body),
			headers: {
				"Content-Type": "application/json",
				Cookie: cookie,
			},
			method,
		});

	beforeAll(async () => {
		const context = await auth.$context;

		const user = await context.internalAdapter.createUser(
			{
				displayUsername: username,
				email: `${username}@sora.invalid`,
				emailVerified: true,
				name: username,
				username,
			},
			{
				method: "email-password",
			},
		);

		await context.internalAdapter.linkAccount({
			accountId: user.id,
			password: await context.password.hash(password),
			providerId: "credential",
			userId: user.id,
		});

		const signedIn = await routes.request("http://localhost/v1/auth/sign-in/username", {
			body: JSON.stringify({
				password,
				username,
			}),
			headers: {
				"Content-Type": "application/json",
			},
			method: "POST",
		});

		cookie = signedIn.headers
			.getSetCookie()
			.map((value) => value.split(";", 1).join(""))
			.join("; ");

		const profile = await profiles.create(user.id, {
			name: "Lists",
		});

		base = `/v1/profiles/${profile.id}/lists`;
	});

	test("creates, renames and deletes a list", async () => {
		const created = await send("POST", "", {
			name: "  Isekai ",
		});

		const { results } = createdBody.parse(await created.json());
		expect(created.status).toBe(201);
		expect(results).toEqual({
			id: results.id,
			name: "Isekai",
			series_ids: [],
		});

		const renamed = await send("PATCH", `/${results.id}`, {
			name: "Funny",
		});

		const listed = await send("GET", "");
		expect(renamed.status).toBe(204);
		expect(await listed.json()).toEqual({
			meta: {
				count: 1,
			},
			results: [
				{
					...results,
					name: "Funny",
				},
			],
		});

		const deleted = await send("DELETE", `/${results.id}`);
		const again = await send("DELETE", `/${results.id}`);
		expect(deleted.status).toBe(204);
		expect(again.status).toBe(404);
		expect(await again.json()).toMatchObject({
			code: "LIST_NOT_FOUND",
		});
	});

	test("refuses blank, overlong and taken names", async () => {
		const blank = await send("POST", "", {
			name: "   ",
		});

		const overlong = await send("POST", "", {
			name: "x".repeat(41),
		});

		await send("POST", "", {
			name: "Isekai",
		});

		const taken = await send("POST", "", {
			name: "isekai",
		});

		expect([blank.status, overlong.status, taken.status]).toEqual([422, 422, 409]);
		expect(await taken.json()).toMatchObject({
			code: "LIST_NAME_TAKEN",
		});
	});

	test("answers 404 for a title or list that does not exist", async () => {
		const created = await send("POST", "", {
			name: "Isekai",
		});

		const { results } = createdBody.parse(await created.json());
		const title = await send("PUT", `/${results.id}/series/missing`);
		const list = await send("PUT", "/missing/series/missing");

		expect([title.status, list.status]).toEqual([404, 404]);
		expect(await title.json()).toMatchObject({
			code: "SERIES_NOT_FOUND",
		});
		expect(await list.json()).toMatchObject({
			code: "LIST_NOT_FOUND",
		});
	});
});
