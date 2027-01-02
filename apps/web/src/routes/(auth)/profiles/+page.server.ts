import { lastingCookie } from "$lib/server/sora";
import { error, redirect } from "@sveltejs/kit";

import type { Actions, PageServerLoad } from "./$types";
import { localPath } from "./destination";

export const load: PageServerLoad = ({ locals }) => {
	if (!locals.viewer) {
		error(401, "Not signed in");
	}

	return {
		profiles: locals.viewer.profiles,
	};
};

export const actions: Actions = {
	select: async ({ request, locals, cookies, url }) => {
		const form = await request.formData();
		const id = form.get("profile");

		if (!locals.viewer) {
			error(401, "Not signed in");
		}

		const profile = locals.viewer.profiles.find((candidate) => candidate.id === id);

		if (!profile) {
			error(404, "No such profile");
		}

		cookies.set("sora_profile", profile.id, lastingCookie(url));

		redirect(303, localPath(url.searchParams.get("redirect"), url.origin) ?? "/");
	},
};
