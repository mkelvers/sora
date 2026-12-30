import { auth } from "@sora/core/auth";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { except } from "hono/combine";
import { secureHeaders } from "hono/secure-headers";

import { onFailure, sendProblem } from "./errors";
import { health } from "./health";
import { contract as transfer } from "./resources/transfer/contract";
import { v1 } from "./v1";

export const app = new Hono()
	.use(
		secureHeaders({
			contentSecurityPolicy: {
				defaultSrc: ["'none'"],
				frameAncestors: ["'none'"],
			},
			// Players on other origins load streams and subtitles directly.
			crossOriginResourcePolicy: false,
		}),
	)
	.use(
		except(
			// An import can be larger, up to the server's own limit. Checking it here would read the body before the session check.
			`/v1${transfer.importLibrary.getRoutingPath()}`,
			bodyLimit({
				maxSize: 1024 * 1024,
				onError: (c) => {
					const response = sendProblem(
						c,
						413,
						"PAYLOAD_TOO_LARGE",
						"The request body is larger than 1 MiB",
					);

					// The rest of the body goes unread, and Bun would wait for this connection at shutdown.
					response.headers.set("Connection", "close");

					return response;
				},
			}),
		),
	)
	.get("/live", (c) => c.json({ status: "ok" }))
	.route("/v1", v1)
	.route(
		"/health",
		health({
			signedIn: async (headers) => {
				const session = await auth.api.getSession({
					headers,
				});

				return session !== null;
			},
		}),
	)
	.notFound((c) =>
		sendProblem(c, 404, "NOT_FOUND", `No endpoint matches ${c.req.method} ${c.req.path}`),
	)
	.onError(onFailure);
