import { Failure } from "$lib/failure";
import { attempt } from "@sora/shared";
import { isHttpError } from "@sveltejs/kit";

interface Notice {
	message: string;
	tone: "error" | "success";
	action?: {
		label: string;
		onclick: () => void;
	};
}

export const notice = $state<{
	current: Notice | null;
}>({
	current: null,
});

export const act = async <TDone>(
	failed: string,
	work: () => PromiseLike<TDone>,
): Promise<boolean> => {
	if (notice.current?.tone === "error") {
		notice.current = null;
	}

	const { error } = await attempt(work());

	if (!error) {
		return true;
	}

	console.error("[Sora] Action failed", error);

	let status: number | null = null;

	if (isHttpError(error.cause)) {
		({ status } = error.cause);
	}

	const { cause, message, next } = new Failure(failed, status);

	notice.current = {
		action: {
			label: next,
			onclick: () => {
				if (cause === "signedOut") {
					const here = encodeURIComponent(location.pathname + location.search);
					location.assign(`/login?redirect=${here}`);
				} else if (cause === "gone") {
					location.reload();
				} else {
					void act(failed, work);
				}
			},
		},
		message,
		tone: "error",
	};

	return false;
};
