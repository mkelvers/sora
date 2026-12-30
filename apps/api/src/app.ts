import { auth } from "@sora/core/auth";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";

import { onFailure, sendProblem } from "./errors";
import { health } from "./health";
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
