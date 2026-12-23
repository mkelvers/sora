import { navigating } from "$app/state";
import { attempt } from "@sora/shared";
import type { HandleClientError } from "@sveltejs/kit/hooks";
import { z } from "zod";

// Skip runtime code generation and its capability probe under the site's CSP.
z.config({ jitless: true });

export const handleError: HandleClientError = async (caught) => {
	if (caught.kind === "unknown" || caught.error.status >= 500) {
		console.error(
			"[Sora] Browser error",
			{
				navigation: navigating.type,
				path: caught.event.url.pathname,
				route: caught.event.route.id,
			},
			caught.error,
		);
	}

	if (caught.kind === "unknown") {
		const { data: answer } = await attempt(
			fetch("/live", {
				cache: "no-store",
			}),
		);

		if (answer?.ok) {
			return;
		}

		// A request that never got an answer has no status of its own.
		return {
			message: "Sora can't be reached",
			status: 503,
		};
	}

	const here = encodeURIComponent(location.pathname + location.search);

	if (caught.error.status === 401) {
		location.assign(`/login?redirect=${here}`);
	}

	if (caught.error.status === 403 && caught.error.message === "Choose a profile first") {
		location.assign(`/profiles?redirect=${here}`);
	}
};
