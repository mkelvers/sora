import { connect, knownProfiles } from "$lib/server/sora";
import { SoraError } from "@sora/sdk";
import { attempt } from "@sora/shared";
import { redirect } from "@sveltejs/kit";

import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ cookies, url }) => {
	const token = cookies.get("sora_session");

	cookies.delete("sora_session", {
		path: "/",
		secure: url.protocol === "https:",
	});
	cookies.delete("sora_profile", {
		path: "/",
		secure: url.protocol === "https:",
	});

	if (token) {
		knownProfiles.delete(token);

		const { error } = await attempt(connect(token).signOut());
		const expired = error instanceof SoraError && error.status === 401;

		if (error && !expired) {
			console.error("[Sora] The session couldn't be ended", error);
			redirect(303, "/login?signout=failed");
		}
	}

	redirect(303, "/login");
};
