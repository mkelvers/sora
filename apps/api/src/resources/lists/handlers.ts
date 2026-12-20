import { OpenAPIHono } from "@hono/zod-openapi";
import { profiles } from "@sora/core/auth";
import { lists } from "@sora/core/library";

import { onInvalidRequest } from "../../errors";
import type { V1Env } from "../../errors";
import { contract } from "./contract";

export const handlers = new OpenAPIHono<V1Env>({
	defaultHook: onInvalidRequest,
})
	.openapi(contract.listLists, async (c) => {
		const profile = await profiles.get(c.get("accountId"), c.req.valid("param").profile_id);
		const results = await lists.list(profile.id);

		return c.json(
			{
				meta: {
					count: results.length,
				},
				results,
			},
			200,
		);
	})

	.openapi(contract.createList, async (c) => {
		const profile = await profiles.get(c.get("accountId"), c.req.valid("param").profile_id);

		return c.json(
			{
				meta: {},
				results: await lists.create(profile.id, c.req.valid("json")),
			},
			201,
		);
	})

	.openapi(contract.renameList, async (c) => {
		const { list_id, profile_id } = c.req.valid("param");
		const profile = await profiles.get(c.get("accountId"), profile_id);
		await lists.rename(profile.id, list_id, c.req.valid("json").name);

		return c.body(null, 204);
	})

	.openapi(contract.deleteList, async (c) => {
		const { list_id, profile_id } = c.req.valid("param");
		const profile = await profiles.get(c.get("accountId"), profile_id);
		await lists.remove(profile.id, list_id);

		return c.body(null, 204);
	})

	.openapi(contract.addToList, async (c) => {
		const { list_id, profile_id, series_id } = c.req.valid("param");
		const profile = await profiles.get(c.get("accountId"), profile_id);
		await lists.addTitle(profile.id, list_id, series_id);

		return c.body(null, 204);
	})

	.openapi(contract.removeFromList, async (c) => {
		const { list_id, profile_id, series_id } = c.req.valid("param");
		const profile = await profiles.get(c.get("accountId"), profile_id);
		await lists.removeTitle(profile.id, list_id, series_id);

		return c.body(null, 204);
	});
