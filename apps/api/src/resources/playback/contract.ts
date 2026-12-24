import { createRoute, z } from "@hono/zod-openapi";
import { MediaSchema } from "@sora/core/models/playback";

import { envelope } from "../../openapi/envelope";
import { json, PlaybackMeta, problem, EpisodeParams } from "../../openapi/schemas";

export const contract = {
	getPlayback: createRoute({
		description:
			"Resolves streams for every version of the episode at once, such as sub and dub, each from the first provider that can play it, with its skip segments. Sources and subtitles are URLs a player fetches directly; they expire, so resolve again rather than storing them.",
		method: "get",
		operationId: "getPlayback",
		path: "/series/{series_id}/episodes/{episode}/playback",
		request: {
			params: EpisodeParams,
			query: z.object({
				exclude_providers: z
					.string()
					.max(1024)
					.transform((value) => value.split(","))
					.optional()
					.openapi({
						description: "Comma-separated provider IDs to skip while recovering playback.",
						type: "string",
					}),
			}),
		},
		responses: {
			200: json(
				envelope(
					z.array(MediaSchema).openapi({
						description:
							"Every English version a provider can stream right now: dub before sub before raw, so the first is the one to play by default. A version no provider can stream right now is left out. A sub carries every subtitle language its provider has, English first, and always has English: as a track, or burned into the picture when `hardsub` is true. A dub carries the sub's WebVTT tracks retimed to its own encode, when the two encodes can be aligned. Raw has none.",
					}),
					PlaybackMeta,
				),
				"Streams and skip segments for every version of the episode.",
			),
			404: problem("No such title, no such episode in it, or nothing streams it."),
			502: problem("Providers list the episode but none can stream it right now."),
		},
		summary: "Get everything needed to play an episode",
		tags: ["Playback"],
	}),
	getStream: createRoute({
		description:
			"Serves a playlist, segment, file, or subtitle through the stream proxy. `getPlayback` hands out these URLs. Only the Sora web app's server may call this and `getPlayback`, with its client key in `X-Sora-Client-Key`, for the account the token was issued to; players reach it through the web app, never directly. A player loading an episode that isn't being watched yet sends `X-Sora-Preparing`, so only a few segments are fetched ahead. Playlists reference their children by relative token, so the token must stay the last path segment. `Range` is honoured for seeking.",
		method: "get",
		operationId: "getStream",
		path: "/streams/{token}",
		request: {
			params: z.object({
				token: z.string().openapi({
					param: {
						in: "path",
						name: "token",
					},
				}),
			}),
		},
		responses: {
			200: {
				content: {
					"application/octet-stream": {
						schema: z.string().openapi({
							format: "binary",
						}),
					},
					"application/vnd.apple.mpegurl": {
						schema: z.string(),
					},
				},
				description: "The resource.",
			},
			206: {
				description: "Part of the resource, for a `Range` request.",
			},
			403: problem("The token is forged, malformed, or expired."),
			502: problem("The upstream host failed."),
		},
		summary: "Fetch a stream resource",
		tags: ["Playback"],
	}),
	startPlayback: createRoute({
		description:
			"Tells Sora that someone started watching the episode, so its openings and endings, and the next episode's, are looked for. `getPlayback` alone doesn't say so, since players also resolve episodes that are never opened.",
		method: "post",
		operationId: "startPlayback",
		path: "/series/{series_id}/episodes/{episode}/playback/started",
		request: {
			params: EpisodeParams,
		},
		responses: {
			204: {
				description: "Noted.",
			},
		},
		summary: "Report that an episode started playing",
		tags: ["Playback"],
	}),
};
