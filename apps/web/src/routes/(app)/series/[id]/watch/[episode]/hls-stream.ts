import { attempt } from "@sora/shared";
import type Hls from "hls.js";

export interface Quality {
	height: number;
	level: number;
}

const forwardBufferSeconds = 120;

export const fitQuality = (qualities: readonly Quality[], height: number | null) => {
	if (height === null) {
		return;
	}

	return qualities.find((candidate) => candidate.height <= height) ?? qualities.at(-1);
};

export const loadHls = async () => {
	const { data } = await attempt(import("hls.js"));

	if (data?.default.isSupported()) {
		return data.default;
	}
};

export class HlsStream {
	readonly url: string;
	readonly start: number;
	readonly hls: Hls;
	#attached = false;
	#qualities: Quality[] | undefined;
	#listed: ((qualities: Quality[]) => void) | undefined;

	constructor(
		HlsPlayer: typeof Hls,
		{ url, start, quality }: { url: string; start: number; quality: number | null },
	) {
		const megabyte = 1000 * 1000;
		let memory = 4;

		if ("deviceMemory" in navigator) {
			memory = Number(navigator.deviceMemory);
		}

		this.url = url;
		this.start = start;
		this.hls = new HlsPlayer({
			abrEwmaDefaultEstimate: 10_000_000,
			backBufferLength: 30,
			fragLoadPolicy: {
				default: {
					errorRetry: {
						maxNumRetry: 2,
						maxRetryDelayMs: 4000,
						retryDelayMs: 500,
					},
					maxLoadTimeMs: 120_000,
					maxTimeToFirstByteMs: 30_000,
					timeoutRetry: {
						maxNumRetry: 4,
						maxRetryDelayMs: 0,
						retryDelayMs: 0,
					},
				},
			},
			maxBufferLength: forwardBufferSeconds,
			maxBufferSize: Math.min(memory * 25, 200) * megabyte,
			maxMaxBufferLength: forwardBufferSeconds,
			startFragPrefetch: true,
			startPosition: start,
			xhrSetup: (request, address) => {
				if (!this.#attached) {
					request.open("GET", address, true);
					request.setRequestHeader("X-Sora-Preparing", "1");
				}
			},
		});

		this.hls.on(HlsPlayer.Events.MANIFEST_PARSED, () => {
			const best = new Map<number, number>();

			for (const [index, level] of this.hls.levels.entries()) {
				if (level.height > 0) {
					best.set(level.height, index);
				}
			}

			const qualities = [...best]
				.map(([height, level]): Quality => ({
					height,
					level,
				}))
				.toSorted((left, right) => right.height - left.height);

			this.#qualities = qualities;

			const chosen = fitQuality(qualities, quality);

			if (chosen) {
				this.hls.nextLevel = chosen.level;
			}

			this.#listed?.(qualities);
		});
	}

	load() {
		this.hls.loadSource(this.url);
	}

	attach(video: HTMLVideoElement, listed: (qualities: Quality[]) => void) {
		this.#attached = true;
		this.#listed = listed;

		if (this.#qualities) {
			listed(this.#qualities);
		}

		this.hls.attachMedia(video);
	}

	destroy() {
		this.hls.destroy();
	}
}
