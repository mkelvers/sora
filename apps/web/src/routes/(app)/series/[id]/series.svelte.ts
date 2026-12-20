interface Notice {
	message: string;
	tone: "error" | "success";
	action?: {
		label: string;
		onclick: () => void;
	};
}

interface FailedPlayback {
	seriesId: string;
	message: string;
	retry?: {
		href: string;
		/** Refetches the player's own playback query, so its cached failure isn't reused. */
		refresh: () => Promise<void>;
		resume?: App.PageState["playbackResume"];
	};
}

/** Only the browser writes this, so it never leaks between requests on the server. */
export const failedPlayback = $state<{
	current: FailedPlayback | null;
}>({
	current: null,
});

export const notice = $state<{
	current: Notice | null;
}>({
	current: null,
});
