import { chooseVersion } from "@sora/sdk";

import { resumePosition } from "./address";
import type { EpisodeAddress } from "./address";
import { HlsStream, loadHls } from "./hls-stream";
import { Preparations } from "./preparations";
import { getEpisode, getPlayback, getPlaybackPreferences, getProgress } from "./watch.remote";

class Preparation {
	#stream: HlsStream | undefined;
	#failed = false;
	readonly #stop: () => void;

	constructor(address: EpisodeAddress) {
		this.#stop = $effect.root(() => {
			const episode = getEpisode(address);
			const playback = getPlayback(address);
			const preferences = getPlaybackPreferences();
			const progress = getProgress(address);

			const failedBefore =
				playback.error || (playback.ready && playback.current?.status !== "ready");

			if (failedBefore) {
				void playback.refresh();
			}

			if (progress.ready) {
				void progress.refresh();
			}

			const source = $derived.by(() => {
				if (playback.current?.status !== "ready" || !preferences.current) {
					return;
				}

				return chooseVersion(playback.current.media, preferences.current).media?.sources[0];
			});

			const url = $derived.by(() => {
				if (source?.format === "hls") {
					return source.url;
				}
			});

			const start = $derived.by(() => {
				if (progress.ready && !progress.loading) {
					return resumePosition(progress.current?.progress);
				}
			});

			const quality = $derived(preferences.current?.quality ?? null);

			$effect(() => {
				void episode.current;
				this.#failed =
					!playback.loading &&
					(playback.error !== undefined || playback.current?.status !== "ready");
			});

			$effect(() => {
				if (url === undefined || start === undefined) {
					return;
				}

				return this.#load(url, start, quality);
			});
		});
	}

	get failed() {
		return this.#failed;
	}

	stop() {
		this.#stop();
	}

	take(url: string, start: number) {
		const stream = this.#stream;
		this.#stream = undefined;
		this.#stop();

		if (stream?.url === url && Math.abs(stream.start - start) < 1) {
			return stream;
		}

		stream?.destroy();
	}

	#load(url: string, start: number, quality: number | null) {
		let stopped = false;

		void (async () => {
			const HlsPlayer = await loadHls();

			if (stopped || !HlsPlayer) {
				return;
			}

			const stream = new HlsStream(HlsPlayer, {
				quality,
				start,
				url,
			});

			stream.hls.on(HlsPlayer.Events.ERROR, (_, { fatal }) => {
				if (fatal && this.#stream === stream) {
					this.#stream = undefined;
					stream.destroy();
				}
			});
			stream.load();
			this.#stream = stream;
		})();

		return () => {
			stopped = true;
			this.#stream?.destroy();
			this.#stream = undefined;
		};
	}
}

export const preparations = new Preparations((address) => new Preparation(address));
