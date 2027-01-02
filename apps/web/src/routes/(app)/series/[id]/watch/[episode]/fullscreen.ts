type Page = Pick<Document, "fullscreenEnabled">;

type Video = Pick<HTMLVideoElement, "webkitEnterFullscreen">;

export const targetOf = (page: Page, video: Video) => {
	if (page.fullscreenEnabled) {
		return "player";
	}

	if (video.webkitEnterFullscreen) {
		return "video";
	}
};
