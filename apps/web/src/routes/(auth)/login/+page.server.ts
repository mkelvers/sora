import { WEB_CLIENT_KEY } from "$app/env/private";
import { lastingCookie, sora } from "$lib/server/sora";
import { SoraError } from "@sora/sdk";
import { attempt } from "@sora/shared";
import { fail, redirect } from "@sveltejs/kit";
import { z } from "zod";

import type { Actions, PageServerLoad } from "./$types";
import { wrongCredentials } from "./rejection";

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.viewer) {
		redirect(303, `/profiles${url.search}`);
	}
};

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		const form = await request.formData();
		const username = String(form.get("username") ?? "");

		const credentials = z
			.object({
				password: z.string().min(1, "Enter your password."),
				username: z.string().trim().toLowerCase().min(1, "Enter your username."),
			})
			.safeParse({
				password: form.get("password") ?? "",
				username,
			});

		if (!credentials.success) {
			const { fieldErrors } = z.flattenError(credentials.error);

			return fail(400, {
				errors: {
					password: fieldErrors.password?.[0],
					username: fieldErrors.username?.[0],
				},
				username,
			});
		}

		const { data, error } = await attempt(
			sora.signIn(credentials.data, {
				headers: {
					"User-Agent": request.headers.get("user-agent") ?? "",
					"X-Forwarded-For": getClientAddress(),
					"X-Sora-Client-Key": WEB_CLIENT_KEY,
				},
			}),
			SoraError,
		);

		if (error && wrongCredentials.has(error.code)) {
			return fail(400, {
				message: "Wrong username or password.",
				username,
			});
		}

		if (error?.status === 429) {
			return fail(429, {
				message: "Too many attempts. Try again in a minute.",
				username,
			});
		}

		if (error) {
			throw error;
		}

		cookies.delete("sora_profile", {
			path: "/",
			secure: url.protocol === "https:",
		});
		cookies.set("sora_session", data.token, lastingCookie(url));

		redirect(303, `/profiles${url.search}`);
	},
};
