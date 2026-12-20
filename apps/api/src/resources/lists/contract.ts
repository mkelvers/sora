import { createRoute, z } from "@hono/zod-openapi";
import { ListInputSchema, ListSchema } from "@sora/core/models/library";

import { CountMetaSchema, envelope } from "../../openapi/envelope";
import {
	EmptyMeta,
	json,
	ListParams,
	problem,
	ProfileParams,
	SeriesIdParam,
	signedIn,
} from "../../openapi/schemas";

const ListedSeriesParams = ListParams.extend({
	series_id: SeriesIdParam,
});

export const contract = {
	addToList: createRoute({
		description:
			"Puts the title in the list. A title that is not on the profile's watchlist is put there as `plan_to_watch`; one already there keeps its status.",
		method: "put",
		operationId: "addToList",
		path: "/profiles/{profile_id}/lists/{list_id}/series/{series_id}",
		request: {
			params: ListedSeriesParams,
		},
		responses: {
			204: {
				description: "Added.",
			},
			401: problem("Not signed in."),
			404: problem(
				"The account has no such profile, the profile has no such list, or the series does not exist.",
			),
		},
		security: signedIn,
		summary: "Put a title in a list",
		tags: ["Profiles"],
	}),
	createList: createRoute({
		description:
			"Creates a list, holding the title given, if any. A profile may have any number of lists, and a title may be in several.",
		method: "post",
		operationId: "createList",
		path: "/profiles/{profile_id}/lists",
		request: {
			body: {
				content: {
					"application/json": {
						schema: ListInputSchema,
					},
				},
				required: true,
			},
			params: ProfileParams,
		},
		responses: {
			201: json(envelope(ListSchema, EmptyMeta), "The new list."),
			401: problem("Not signed in."),
			404: problem("The account has no such profile, or the series does not exist."),
			409: problem("The profile already has a list with this name."),
			422: problem("The body is invalid."),
		},
		security: signedIn,
		summary: "Create a list",
		tags: ["Profiles"],
	}),
	deleteList: createRoute({
		description: "Deletes the list. Its titles stay on the profile's watchlist.",
		method: "delete",
		operationId: "deleteList",
		path: "/profiles/{profile_id}/lists/{list_id}",
		request: {
			params: ListParams,
		},
		responses: {
			204: {
				description: "Deleted.",
			},
			401: problem("Not signed in."),
			404: problem("The account has no such profile, or the profile has no such list."),
		},
		security: signedIn,
		summary: "Delete a list",
		tags: ["Profiles"],
	}),
	listLists: createRoute({
		description:
			"Every list of the profile with the IDs of its titles, the oldest list first. A title taken off the watchlist is left out, and is back in its lists once it is on the watchlist again. `listWatchlist` has the titles' cards and statuses.",
		method: "get",
		operationId: "listLists",
		path: "/profiles/{profile_id}/lists",
		request: {
			params: ProfileParams,
		},
		responses: {
			200: json(envelope(z.array(ListSchema), CountMetaSchema), "The lists."),
			401: problem("Not signed in."),
			404: problem("The account has no such profile."),
		},
		security: signedIn,
		summary: "The profile's lists",
		tags: ["Profiles"],
	}),
	removeFromList: createRoute({
		description: "Takes the title out of the list. It stays on the profile's watchlist.",
		method: "delete",
		operationId: "removeFromList",
		path: "/profiles/{profile_id}/lists/{list_id}/series/{series_id}",
		request: {
			params: ListedSeriesParams,
		},
		responses: {
			204: {
				description: "Removed.",
			},
			401: problem("Not signed in."),
			404: problem("The account has no such profile, or the profile has no such list."),
		},
		security: signedIn,
		summary: "Take a title out of a list",
		tags: ["Profiles"],
	}),
	renameList: createRoute({
		description: "Gives the list another name.",
		method: "patch",
		operationId: "renameList",
		path: "/profiles/{profile_id}/lists/{list_id}",
		request: {
			body: {
				content: {
					"application/json": {
						schema: ListInputSchema.pick({
							name: true,
						}),
					},
				},
				required: true,
			},
			params: ListParams,
		},
		responses: {
			204: {
				description: "Renamed.",
			},
			401: problem("Not signed in."),
			404: problem("The account has no such profile, or the profile has no such list."),
			409: problem("The profile already has another list with this name."),
			422: problem("The body is invalid."),
		},
		security: signedIn,
		summary: "Rename a list",
		tags: ["Profiles"],
	}),
};
