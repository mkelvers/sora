import { attempt } from "@sora/shared";

type Video = Pick<
	HTMLVideoElement,
	"paused" | "seeking" | "play" | "pause" | "addEventListener" | "removeEventListener"
>;

export class PlaybackSync {
	readonly #player: { paused: boolean };

	constructor(player: { paused: boolean }) {
		this.#player = player;
	}

	follow = (video: Video) => {
		if (this.#player.paused) {
			if (!video.paused) {
				video.pause();
			}

			return;
		}

		const play = async () => {
			// Safari can freeze on the first frame when playing starts before the seek to it is over.
			if (!video.paused || video.seeking) {
				return;
			}

			const { error } = await attempt(video.play(), DOMException);

			if (error && error.name !== "AbortError") {
				this.#player.paused = true;
			}
		};

		void play();
		video.addEventListener("canplay", play);
		video.addEventListener("seeked", play);

		return () => {
			video.removeEventListener("canplay", play);
			video.removeEventListener("seeked", play);
		};
	};
}
