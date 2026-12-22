import { error } from "@sveltejs/kit";

import { act } from "./notice.svelte";

export const endSession = () =>
	act("Failed to sign you out.", async () => {
		const response = await fetch("/logout", {
			method: "POST",
		});

		if (!response.redirected) {
			error(response.status);
		}

		location.assign(response.url);
	});
