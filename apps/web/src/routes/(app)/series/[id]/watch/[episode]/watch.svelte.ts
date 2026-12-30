import { browser } from "$app/env";
import { goto } from "$app/navigation";
import { Preferences } from "$lib/preferences";
import type { PlaybackMedia } from "@sora/sdk";
import { attempt } from "@sora/shared";
import type Hls from "hls.js";
import type JASSUB from "jassub";
import type { Attachment } from "svelte/attachments";
import { on } from "svelte/events";
import { createSubscriber } from "svelte/reactivity";
import { z } from "zod";

import { canDraw } from "./glyphs";
import { fitQuality, HlsStream, loadHls } from "./hls-stream";
import type { Quality } from "./hls-stream";

type Source = PlaybackMedia["sources"][number];

type Subtitle = PlaybackMedia["subtitles"][number];

interface Range {
	start: number;
	end: number;
}

type TakePrepared = (url: string, start: number) => HlsStream | undefined;

const preferences = new Preferences("player");

if (browser) {
	attempt(import("hls.js"));
}

export class Player {
	static #native(video: HTMLVideoElement, url: string, start: number, failed: () => void) {
		const stop = on(video, "error", failed);
		video.src = url;
		video.currentTime = start;

		return stop;
	}

	static readonly #fullscreen = createSubscriber((update) => {
		on(document, "fullscreenchange", update);
	});

	root?: HTMLElement;
	video = $state.raw<HTMLVideoElement>();
	frame?: HTMLCanvasElement;
	holdingFrame = $state(false);
	paused = $state(false);
	time = $state(0);
	duration = $state(0);
	buffered = $state<Range[]>([]);
	volume = $state(1);
	muted = $state(false);
	speed = $state(1);
	readyState = $state(0);
	idle = $state(false);
	cues = $state<VTTCue[]>([]);
	scripted = $state(false);
	qualities = $state<Quality[]>([]);
	quality = $state<number | null>(null);

	chosen = $derived(fitQuality(this.qualities, this.quality));

	silent = $derived(this.muted || this.volume === 0);

	played = $derived.by(() => {
		if (this.duration > 0) {
			return this.time / this.duration;
		}

		return 0;
	});
	loaded = $derived.by(() => {
		const range = this.buffered.find((span) => span.start <= this.time && this.time <= span.end);

		if (range && this.duration > 0) {
			return range.end / this.duration;
		}

		return 0;
	});
	buffering = $derived(
		this.readyState < 3 &&
			!this.paused &&
			!this.buffered.some((range) => range.start <= this.time && this.time + 0.5 < range.end),
	);

	#timer: ReturnType<typeof setTimeout> | undefined;
	#dismissing = false;
	#resume: number | undefined;
	#instance: Hls | undefined;
	#frameSession = 0;

	#episodes: () => {
		next?: string;
		previous?: string;
	};

	constructor(
		start: number,
		quality: number | null,
		episodes: () => {
			next?: string;
			previous?: string;
		},
	) {
		this.#episodes = episodes;
		this.time = start;
		this.#resume = start;

		this.volume = preferences.get("volume", z.number().min(0).max(1)) ?? 1;
		this.muted = preferences.get("muted", z.boolean()) ?? false;
		this.speed = preferences.get("speed", z.number().positive()) ?? 1;
		this.quality = quality;
	}

	remember = () => {
		preferences.set("volume", this.volume);
		preferences.set("muted", this.muted);
		preferences.set("speed", this.speed);
	};

	setQuality = (height: number | null) => {
		if (height === this.quality) {
			return;
		}

		this.quality = height;

		if (this.#instance) {
			this.#instance.nextLevel = this.chosen?.level ?? -1;
		}
	};

	get fullscreen() {
		Player.#fullscreen();

		return this.root !== undefined && document.fullscreenElement === this.root;
	}

	get resumePosition() {
		return this.#resume ?? this.time;
	}

	load = (start: number) => {
		this.#frameSession += 1;
		this.holdingFrame = false;

		if (this.frame) {
			this.frame.width = 0;
			this.frame.height = 0;
		}

		this.#resume = start;
		this.paused = false;
		this.duration = 0;
		this.cues = [];
	};

	wake = () => {
		this.idle = false;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => (this.idle = true), 3000);
	};

	toggleFullscreen = () => {
		if (document.fullscreenElement) {
			document.exitFullscreen();
		} else {
			this.root?.requestFullscreen();
		}
	};

	setVolume = (volume: number) => {
		this.volume = volume;
		this.muted = volume === 0;
	};

	nudgeVolume = (step: number) =>
		this.setVolume(Math.round(Math.min(Math.max(this.volume + step, 0), 1) * 100) / 100);

	toggleMute = () => {
		if (!this.silent) {
			this.muted = true;

			return;
		}

		// Unmuting at zero would still play no sound.
		this.setVolume(this.volume || 0.5);
	};

	seekTo = (fraction: number) => {
		if (this.duration > 0) {
			this.time = this.duration * fraction;
		}
	};

	onpointerdown = () => {
		this.#dismissing = document.querySelector(":popover-open") !== null;
	};

	onclick = () => {
		if (!this.#dismissing) {
			this.paused = !this.paused;
		}
	};

	onkeydown = (event: KeyboardEvent) => {
		const { target } = event;

		const ignored =
			!(target instanceof Element) ||
			event.defaultPrevented ||
			event.metaKey ||
			event.ctrlKey ||
			event.altKey;

		if (ignored) {
			return;
		}

		this.wake();

		const inPlayer = target === document.body || this.root?.contains(target);

		const captured = target.closest(
			'textarea, [contenteditable], input:not([type="range"]), :popover-open',
		);

		const controlOwnsKey =
			target.matches(":focus-visible") &&
			(target.matches('input[type="range"]') || (event.key === " " && target.closest("button, a")));

		const foreign = !inPlayer || captured || controlOwnsKey;

		if (foreign) {
			return;
		}

		const toggle = () => (this.paused = !this.paused);
		const { next, previous } = this.#episodes();

		const actions = new Map<string, () => void>(
			Object.entries({
				" ": toggle,
				ArrowDown: () => this.nudgeVolume(-0.1),
				ArrowLeft: () => (this.time -= 10),
				ArrowRight: () => (this.time += 10),
				ArrowUp: () => this.nudgeVolume(0.1),
				f: this.toggleFullscreen,
				j: () => (this.time -= 10),
				k: toggle,
				l: () => (this.time += 10),
				m: this.toggleMute,
			}),
		);

		if (next) {
			actions.set("N", () => goto(next));
		}

		if (previous) {
			actions.set("P", () => goto(previous));
		}

		let action = actions.get(event.key);

		if (!action && /^[0-9]$/u.test(event.key)) {
			action = () => this.seekTo(Number(event.key) / 10);
		}

		if (action) {
			event.preventDefault();
			action();
		}
	};

	playback: Attachment<HTMLVideoElement> = (video) => {
		if (this.paused === video.paused) {
			return;
		}

		if (this.paused) {
			video.pause();

			return;
		}

		void this.#play(video);
	};

	async #play(video: HTMLVideoElement) {
		const { error } = await attempt(video.play(), DOMException);

		if (error && error.name !== "AbortError") {
			this.paused = true;
		}
	}

	stream =
		(
			source: Source | undefined,
			onFailure: (source: Source) => void,
			take: TakePrepared,
		): Attachment<HTMLVideoElement> =>
		(video) => {
			if (!source) {
				return;
			}

			const start = this.#resume ?? 0;
			const frameSession = this.#frameSession;
			this.#resume = undefined;

			const capture = () => {
				const canvas = this.frame;
				const hasFrame = video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
				const canCapture = canvas && hasFrame && frameSession === this.#frameSession;

				if (!canCapture) {
					return;
				}

				const context = canvas.getContext("2d");

				if (!context) {
					return;
				}

				canvas.width = video.videoWidth;
				canvas.height = video.videoHeight;
				context.drawImage(video, 0, 0);
			};

			// Waiting can precede an error that discards the decoder's current frame.
			const stopWaiting = on(video, "waiting", capture);

			const frameCallback = video.requestVideoFrameCallback(() => {
				this.holdingFrame = false;

				if (this.frame) {
					this.frame.width = 0;
					this.frame.height = 0;
				}
			});

			const failed = () => {
				this.#resume = video.currentTime || start;
				onFailure(source);
			};

			const stop = this.#loadStream(video, source, start, failed, take);

			return () => {
				this.#resume ??= video.currentTime || start;
				capture();

				if (frameSession === this.#frameSession) {
					this.holdingFrame = (this.frame?.width ?? 0) > 0;
				}

				video.cancelVideoFrameCallback(frameCallback);
				stopWaiting();
				stop();
				this.cues = [];
				video.removeAttribute("src");
				video.load();
			};
		};

	#loadStream(
		video: HTMLVideoElement,
		{ format, url }: Source,
		start: number,
		failed: () => void,
		take: TakePrepared,
	) {
		if (format !== "hls") {
			return Player.#native(video, url, start, failed);
		}

		let stream = take(url, start);
		let stopNative: (() => void) | undefined;
		let detached = false;

		void (async () => {
			const HlsPlayer = await loadHls();

			if (detached) {
				return;
			}

			if (!HlsPlayer) {
				stopNative = Player.#native(video, url, start, failed);

				return;
			}

			const prepared = stream;

			const current =
				prepared ??
				new HlsStream(HlsPlayer, {
					quality: this.quality,
					start,
					url,
				});

			const { hls } = current;
			stream = current;
			this.#instance = hls;

			let recovered = false;
			hls.on(HlsPlayer.Events.ERROR, (_, data) => {
				if (!data.fatal) {
					return;
				}

				const canRecover =
					data.type === HlsPlayer.ErrorTypes.MEDIA_ERROR && video.error && !recovered;

				if (canRecover) {
					recovered = true;
					hls.recoverMediaError();

					return;
				}

				failed();
			});

			if (!prepared) {
				current.load();
			}

			current.attach(video, (qualities) => {
				this.qualities = qualities;
			});
		})();

		return () => {
			detached = true;
			stopNative?.();
			stream?.destroy();
			this.#instance = undefined;
			this.qualities = [];
		};
	}

	script =
		(track: Subtitle | undefined): Attachment<HTMLElement> =>
		(layer) => {
			const { video } = this;
			const script = track?.script;

			const drawable = track && script && video;

			if (!drawable) {
				return;
			}

			const covered = new Set(["Latn", "Cyrl", "Grek", "Hebr"]);
			const stopped = new AbortController();
			const canvas = document.createElement("canvas");
			canvas.className = "absolute";
			layer.append(canvas);

			let renderer: JASSUB | undefined;

			const draw = async () => {
				const scriptMs = 15_000;
				const fontMs = 4000;

				const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(scriptMs)]);
				const base = new URL(script.fonts, location.href);

				const [library, content, listed] = await Promise.all([
					import("jassub"),
					fetch(script.url, {
						signal,
					}).then((response) => {
						if (!response.ok) {
							throw new Error(`The subtitle script answered ${response.status}`);
						}

						return response.text();
					}),
					fetch(base, {
						signal,
					})
						.then((response) => response.json())
						.then((body) =>
							z
								.object({
									complete: z.boolean(),
									fonts: z.array(z.string().min(1)),
								})
								.parse(body),
						),
				]);

				const loaded: Uint8Array[] = [];
				const downloaded = Player.#download(listed.fonts, base, stopped.signal, loaded);

				const late = Promise.withResolvers<false>();
				setTimeout(() => late.resolve(false), fontMs);
				const intime = await Promise.race([downloaded, late.promise]);

				if (stopped.signal.aborted) {
					return;
				}

				const fonts = loaded.splice(0);
				const writing = new Intl.Locale(track.language).maximize().script ?? "";
				const drawn = intime && listed.complete && canDraw(content, fonts);
				const unreadable = !drawn && !covered.has(writing);

				if (unreadable) {
					throw new Error("The subtitle script's fonts can't draw it");
				}

				renderer = new library.default({
					canvas,
					fonts,
					maxRenderHeight: 1080,
					queryFonts: false,
					subContent: content,
					video,
				});

				const slow = Promise.withResolvers<never>();

				setTimeout(
					() => slow.reject(new Error("The subtitle renderer took too long to start")),
					scriptMs,
				);

				const ready = await attempt(Promise.race([renderer.ready, slow.promise]));

				if (ready.error) {
					throw ready.error;
				}

				if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
					await renderer.manualRender(
						{
							expectedDisplayTime: performance.now(),
							height: video.videoHeight,
							mediaTime: video.currentTime,
							width: video.videoWidth,
						},
						true,
					);
				}

				this.scripted = !stopped.signal.aborted;

				await downloaded;
				const arrived = loaded.splice(0);
				const addable = arrived.length > 0 && renderer && !stopped.signal.aborted;

				if (addable) {
					await renderer.renderer.addFonts(arrived);
					await renderer.resize(true);
				}
			};

			const run = async () => {
				const { error } = await attempt(draw());

				const failed = error && !stopped.signal.aborted && !this.scripted;

				if (failed) {
					console.warn(`Showing plain subtitles: ${error.message}`);
					const failing = renderer;
					renderer = undefined;
					await attempt(failing?.destroy() ?? Promise.resolve());
				}
			};

			void run();

			return () => {
				stopped.abort();
				this.scripted = false;
				void attempt(renderer?.destroy() ?? Promise.resolve());
				canvas.remove();
			};
		};

	static async #download(fonts: string[], base: URL, signal: AbortSignal, loaded: Uint8Array[]) {
		const parallel = 3;
		const queue = [...fonts];
		let complete = true;

		const take = async (): Promise<void> => {
			const font = queue.shift();

			if (font === undefined) {
				return;
			}

			const { data, error } = await attempt(
				fetch(new URL(font, base), {
					signal,
				}).then(async (response) => {
					if (!response.ok) {
						throw new Error(`A subtitle font answered ${response.status}`);
					}

					return new Uint8Array(await response.arrayBuffer());
				}),
			);

			if (error) {
				complete = false;
			} else {
				loaded.push(data);
			}

			await take();
		};

		await Promise.all(Array.from({ length: parallel }, take));

		return complete;
	}

	caption =
		(shown: boolean): Attachment<HTMLTrackElement> =>
		(element) => {
			const { track } = element;

			if (!shown) {
				track.mode = "disabled";

				return;
			}

			track.mode = "hidden";

			const update = () => {
				this.cues = [...(track.activeCues ?? [])].filter(
					(cue): cue is VTTCue => cue instanceof VTTCue,
				);
			};

			track.addEventListener("cuechange", update);

			return () => {
				track.removeEventListener("cuechange", update);
				this.cues = [];
			};
		};
}
