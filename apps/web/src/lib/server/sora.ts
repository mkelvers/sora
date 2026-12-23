import { SORA_API_URL, WEB_CLIENT_KEY } from "$app/env/private";
import { getRequestEvent } from "$app/server";
import { route, SoraClient, SoraError } from "@sora/sdk";
import type { Profile } from "@sora/sdk";
import { attempt, defined } from "@sora/shared";
import { error } from "@sveltejs/kit";

export const connect = (token?: string) =>
	new SoraClient({
		baseUrl: SORA_API_URL,
		fetch: async (...request) => {
			const { data, error: failure } = await attempt(fetch(...request));

			if (failure) {
				console.error("[Sora] The API can't be reached", failure);
				error(503, "Sora can't be reached");
			}

			return data;
		},
		headers: {
			...(token && {
				Authorization: `Bearer ${token}`,
				"X-Sora-Client-Key": WEB_CLIENT_KEY,
			}),
		},
	});

export const sora = connect();

export const lastingCookie = (url: URL) =>
	({
		httpOnly: true,
		maxAge: 90 * 24 * 60 * 60,
		path: "/",
		sameSite: "lax",
		secure: url.protocol === "https:",
	}) as const;

export const knownProfiles = new Map<
	string,
	{
		profiles: Profile[];
		at: number;
	}
>();

export const listProfiles = async (client: SoraClient, token: string) => {
	const known = knownProfiles.get(token);

	if (known && Date.now() - known.at < 30_000) {
		return known.profiles;
	}

	const { data, error: listFailure } = await attempt(client.request(route.listProfiles), SoraError);

	if (listFailure && listFailure.status !== 401) {
		throw listFailure;
	}

	if (knownProfiles.size > 500) {
		knownProfiles.clear();
	}

	if (data) {
		knownProfiles.set(token, {
			at: Date.now(),
			profiles: data,
		});
	} else {
		knownProfiles.delete(token);
	}

	return data;
};

export const remoteViewer = () => {
	const viewer = defined(getRequestEvent().locals.viewer);

	return {
		profile: defined(viewer.profile),
		sora: viewer.sora,
	};
};
