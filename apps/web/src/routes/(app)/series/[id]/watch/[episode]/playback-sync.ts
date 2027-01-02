import { attempt } from "@sora/shared";

type Video = Pick<
	HTMLVideoElement,
	"paused" | "play" | "pause" | "addEventListener" | "removeEventListener"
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
			if (!video.paused) {
				return;
			}

			const { error } = await attempt(video.play(), DOMException);

			if (error && error.name !== "AbortError") {
				this.#player.paused = true;
			}
		};

		void play();
		video.addEventListener("canplay", play);

		return () => video.removeEventListener("canplay", play);
	};
}
