import { command } from "$app/server";
import { remoteViewer } from "$lib/server/sora";
import { refreshStatus } from "$routes/(app)/tracking.server";
import { route } from "@sora/sdk";
import { z } from "zod";

import { getLists } from "./watchlist.remote";

const ListedTitle = z.object({
	listId: z.string(),
	seriesId: z.string(),
});

export const create = command(
	z.object({
		name: z.string(),
		seriesId: z.string().optional(),
	}),
	async ({ name, seriesId }) => {
		const { sora, profile } = remoteViewer();

		const created = await sora.request(route.createList, {
			body: {
				name,
				series_id: seriesId,
			},
			params: {
				profile_id: profile.id,
			},
		});

		await refreshStatus();

		return created;
	},
);

export const rename = command(
	z.object({
		listId: z.string(),
		name: z.string(),
	}),
	async ({ listId, name }) => {
		const { sora, profile } = remoteViewer();
		await sora.request(route.renameList, {
			body: {
				name,
			},
			params: {
				list_id: listId,
				profile_id: profile.id,
			},
		});
		await getLists().refresh();
	},
);

export const discard = command(
	z.object({
		listId: z.string(),
	}),
	async ({ listId }) => {
		const { sora, profile } = remoteViewer();
		await sora.request(route.deleteList, {
			params: {
				list_id: listId,
				profile_id: profile.id,
			},
		});
		await getLists().refresh();
	},
);

export const add = command(ListedTitle, async ({ listId, seriesId }) => {
	const { sora, profile } = remoteViewer();
	await sora.request(route.addToList, {
		params: {
			list_id: listId,
			profile_id: profile.id,
			series_id: seriesId,
		},
	});
	await refreshStatus();
});

export const remove = command(ListedTitle, async ({ listId, seriesId }) => {
	const { sora, profile } = remoteViewer();
	await sora.request(route.removeFromList, {
		params: {
			list_id: listId,
			profile_id: profile.id,
			series_id: seriesId,
		},
	});
	await getLists().refresh();
});
