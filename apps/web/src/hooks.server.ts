import { connect, knownProfiles, lastingCookie, listProfiles } from "$lib/server/sora";
import { handoverKey, startedInPopup } from "$routes/(app)/settings/library/connection";
import { SoraError } from "@sora/sdk";
import { error, redirect } from "@sveltejs/kit";
import type { RequestEvent } from "@sveltejs/kit";
import type { Handle, HandleServerError } from "@sveltejs/kit/hooks";

class Visit {
	readonly #event: RequestEvent;

	constructor(event: RequestEvent) {
		this.#event = event;
	}

	get isPage() {
		return (
			this.#event.request.method === "GET" &&
			!this.#event.isDataRequest &&
			!this.#event.isRemoteRequest &&
			!this.#event.url.pathname.startsWith("/api")
		);
	}

	get destination() {
		const openPaths = ["/login", "/logout", "/profiles"];
		const isOpen = openPaths.some((path) => this.#event.url.pathname.startsWith(path));

		if (!this.isPage || isOpen) {
			return null;
		}

		const here = encodeURIComponent(this.#event.url.pathname + this.#event.url.search);

		if (!this.#event.locals.viewer) {
			return `/login?redirect=${here}`;
		}

		if (!this.#event.locals.viewer.profile) {
			return `/profiles?redirect=${here}`;
		}

		return null;
	}

	get returnsToPopup() {
		const { url } = this.#event;

		return (
			url.pathname === "/settings/library" &&
			(url.searchParams.has("code") || url.searchParams.has("error")) &&
			startedInPopup(url.search)
		);
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	// Signing out has to work while the API is down, and it needs no viewer.
	if (event.route.id === "/live" || event.route.id === "/(auth)/logout") {
		return resolve(event);
	}

	if (new Visit(event).returnsToPopup) {
		/** Hands the code to the page that opened the popup and closes it, so the popup never shows the app. */
		return new Response(
			`<!doctype html><meta charset="utf-8"><title>Sora</title><meta name="color-scheme" content="dark"><body style="margin:0;display:grid;min-height:100vh;place-items:center;background:#000;color:#9a9a9a;font:14px system-ui,sans-serif"><p>Done. You can close this window.</p><script>try{localStorage.setItem(${JSON.stringify(handoverKey)},location.search)}catch{}window.close()</script>`,
			{
				headers: {
					"Cache-Control": "no-store",
					"Content-Type": "text/html; charset=utf-8",
				},
			},
		);
	}

	event.locals.viewer = null;

	const token = event.cookies.get("sora_session");

	if (token) {
		const sora = connect(token);

		const profiles = await listProfiles(sora, token);

		if (profiles) {
			const chosen = event.cookies.get("sora_profile");
			const profile = profiles.find((candidate) => candidate.id === chosen) ?? null;

			event.locals.viewer = {
				profile,
				profiles,
				sora,
			};

			// Background requests could put back a cookie that signing out or a new password just replaced.
			if (new Visit(event).isPage) {
				event.cookies.set("sora_session", token, lastingCookie(event.url));
			}

			if (profile) {
				event.cookies.set("sora_profile", profile.id, lastingCookie(event.url));
			}
		} else {
			event.cookies.delete("sora_session", {
				path: "/",
				secure: event.url.protocol === "https:",
			});
			event.cookies.delete("sora_profile", {
				path: "/",
				secure: event.url.protocol === "https:",
			});
		}
	}

	const { destination } = new Visit(event);

	if (destination) {
		redirect(303, destination);
	}

	if (event.isRemoteRequest) {
		if (!event.locals.viewer) {
			error(401, "Not signed in");
		}

		if (!event.locals.viewer.profile) {
			error(403, "Choose a profile first");
		}
	}

	const response = await resolve(event);

	const changing = token && !event.isRemoteRequest && event.request.method !== "GET";

	if (changing) {
		knownProfiles.delete(token);
	}

	response.headers.set("X-Robots-Tag", "noindex, nofollow");
	response.headers.set("X-Content-Type-Options", "nosniff");
	response.headers.set("X-Frame-Options", "DENY");
	response.headers.set("Referrer-Policy", "same-origin");
	response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
	response.headers.set(
		"Permissions-Policy",
		"camera=(), microphone=(), geolocation=(), payment=()",
	);

	if (event.url.protocol === "https:") {
		response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
	}

	return response;
};

export const handleError: HandleServerError = (caught) => {
	if (caught.kind === "unknown" || caught.error.status >= 500) {
		console.error(
			"[Sora] Server error",
			{
				remote: caught.event.isRemoteRequest,
				route: caught.event.route.id,
			},
			caught.error,
		);
	}

	if (caught.error instanceof SoraError) {
		const { message, status } = caught.error;
		const token = caught.event.cookies.get("sora_session");

		if (status === 401 && token) {
			knownProfiles.delete(token);
		}

		// An answer that breaks the contract keeps the API's own 200.
		if (status < 400) {
			return {
				message,
			};
		}

		return {
			message,
			status,
		};
	}
};
