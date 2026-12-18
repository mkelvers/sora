import { attempt, defined, second, wait } from "@sora/shared";

import type { ProviderVideo } from "../providers/provider";
import { unwrapDisguised } from "../proxy/segment";
import { mirrorsFor, readTarget } from "../proxy/upstream";
import { StreamUpstreamError } from "../proxy/upstream-error";
import { audio } from "../skips/segments";
import { sampleRate } from "./whisper";

/** Listening to a dub was left for later, because someone started streaming while it downloaded. */
export class YieldedError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "YieldedError";
	}
}

/**
 * How long to rest after downloading `bytes` of a segment in `tookMs`, so
 * the download stays within its cap however fast the host answers.
 *
 * The homelab shares one Wi-Fi radio, about 90 Mbit/s in and out together,
 * between this download and every stream it proxies, which takes a stream's
 * bitrate twice: once in from the host and once out to the player. A 1080p
 * episode peaks at 10 to 13 Mbit/s, so a viewer takes up to 26 Mbit/s, and
 * skip detection downloading at 67 Mbit/s starved one. Capped at 12 Mbit/s,
 * the download leaves room for two viewers at once, and still reads a
 * 250 MB episode in under three minutes, less than whisper.cpp takes to
 * hear it.
 *
 * Requests are at least two seconds apart. Segment hosts count requests,
 * not bytes: nekotube.cc answered the homelab with 429 and a six-minute
 * `Retry-After` right after a viewer's session there, and the stream proxy
 * shares the address, so a throttled download is a throttled viewer. A
 * player asks for a segment every 4 to 10 seconds once its buffer is full;
 * this asks about three times as often, and still reads an episode's 300 or
 * so segments in about ten minutes.
 */
export const restAfter = (bytes: number, tookMs: number) => {
	/** 12 Mbit/s. */
	const bytesPerSecond = 1_500_000;

	const shortestGapMs = 2 * second;

	return Math.max(0, Math.max(shortestGapMs, (bytes / bytesPerSecond) * second) - tookMs);
};

/**
 * The whole of a dub's English audio as a WAV file whisper.cpp reads: one
 * channel at its sample rate, read from the English rendition of a master
 * that has one (see {@link audio}). The segments are downloaded one at a time, within the
 * cap {@link restAfter} keeps, and decoded by ffmpeg as they arrive; nothing
 * is written to disk.
 *
 * Every half minute of downloading, `keepGoing` is asked whether to go on.
 * A segment that fails is read again a few times, soon after. One the host
 * answers with 429 is throttled for longer than a read waits out, and asking
 * again during that only adds to the count, so it is asked again ten
 * minutes later, up to five times, with `keepGoing` asked before each.
 *
 * `signal` gives up on it at once: a wait ends, the segment being read is
 * dropped, and ffmpeg is killed.
 *
 * @returns The WAV file, how many seconds of sound the dub lacks, which are
 *   silence in it, and how many bytes were downloaded for it.
 * @throws {YieldedError} when `keepGoing` says to stop.
 * @throws {MissingAudioError} when the dub lists audio languages and none is English.
 * @throws {Error} when the playlist or a segment cannot be read, the stream
 *   is encrypted, or ffmpeg finds no audio in it; once `signal` is aborted,
 *   whatever the step it stopped threw.
 */
export const readAudio = async (
	video: Pick<ProviderVideo, "url" | "headers">,
	{
		keepGoing,
		signal,
	}: {
		keepGoing: () => Promise<boolean>;
		signal?: AbortSignal;
	},
) => {
	/** How often `keepGoing` is asked. */
	const askEveryMs = 30 * second;

	/** Reads of one segment before the download fails. */
	const attempts = 6;

	/**
	 * Cloudflare-fronted hosts throttled the homelab for 6 and 36 minutes;
	 * five waits outlast both.
	 */
	const throttledWaitMs = 10 * 60 * second;

	const stream = await audio(video, {
		language: "en",
		signal,
	});

	const urls = stream.segments.map((segment) => segment.url);

	// Fragmented MP4 segments decode only after their initialization section.
	if (stream.initialization) {
		urls.unshift(stream.initialization);
	}

	if (urls.length === 0) {
		throw new Error("The stream has no segments");
	}

	const ffmpeg = Bun.spawn(
		[
			"ffmpeg",
			"-loglevel",
			"level+verbose",
			"-i",
			"pipe:0",
			"-vn",
			// Some dubs lack seconds of sound. Left out, they would make everything
			// said after them seem to come that much earlier, so they become silence.
			// Resampled first, so ffmpeg reports the silence in samples of the WAV file.
			"-af",
			`aresample=${sampleRate},aresample=async=1`,
			"-ac",
			"1",
			"-ar",
			String(sampleRate),
			"-c:a",
			"pcm_s16le",
			"-f",
			"wav",
			"pipe:1",
		],
		{
			stderr: "pipe",
			stdin: "pipe",
			stdout: "pipe",
		},
	);

	// Stopping kills ffmpeg whatever step the download is at, decoding included.
	// Asked to stop with SIGTERM, ffmpeg goes on waiting for its input forever.
	const listening = new AbortController();

	signal?.addEventListener(
		"abort",
		() => {
			ffmpeg.kill("SIGKILL");
		},
		{
			once: true,
			signal: listening.signal,
		},
	);

	try {
		const read = async (url: string, tries = 1): Promise<Uint8Array> => {
			const { data, error } = await attempt(
				readTarget(
					{
						accountId: "",
						expiresAt: 0,
						headers: video.headers,
						kind: "segment",
						mirrors: mirrorsFor(url, stream.playlistUrl),
						url,
					},
					signal,
				),
			);

			if (!error) {
				return unwrapDisguised(data.bytes);
			}

			signal?.throwIfAborted();

			if (tries === attempts) {
				throw error;
			}

			const throttled = error instanceof StreamUpstreamError && error.status === 429;

			if (!throttled) {
				await wait(tries * 1.5 * second, signal);

				return await read(url, tries + 1);
			}

			await wait(throttledWaitMs, signal);

			if (!(await keepGoing())) {
				throw new YieldedError("Someone started streaming");
			}

			return await read(url, tries + 1);
		};

		const output = new Response(ffmpeg.stdout).bytes();
		const logged = new Response(ffmpeg.stderr).text();
		let downloaded = 0;
		let next = 0;
		let askedAt = performance.now();

		// One segment at a time, each read only once ffmpeg has taken the one before.
		const segments = new ReadableStream<Uint8Array>({
			pull: async (controller) => {
				const url = urls[next];

				if (!url) {
					controller.close();

					return;
				}

				if (performance.now() - askedAt >= askEveryMs) {
					if (!(await keepGoing())) {
						throw new YieldedError("Someone started streaming");
					}

					askedAt = performance.now();
				}

				const startedAt = performance.now();
				const bytes = await read(url);

				downloaded += bytes.length;
				next += 1;
				controller.enqueue(bytes);
				await wait(restAfter(bytes.length, performance.now() - startedAt), signal);
			},
		});

		// A segment that cannot be read fails the download; ffmpeg's input
		// refusing a segment, as it does once ffmpeg stopped reading, is handed
		// back, so ffmpeg can say why it stopped.
		const written = await attempt(
			(async () => {
				for await (const bytes of segments) {
					const fed = await attempt(
						(async () => {
							ffmpeg.stdin.write(bytes);
							await ffmpeg.stdin.flush();
						})(),
					);

					if (fed.error) {
						return fed.error;
					}
				}

				const ended = await attempt(
					(async () => {
						await ffmpeg.stdin.end();
					})(),
				);

				return ended.error;
			})(),
		);

		if (written.error) {
			ffmpeg.kill("SIGKILL");
			throw written.error;
		}

		const refused = written.data;
		const exitCode = await ffmpeg.exited;
		const log = await logged;

		signal?.throwIfAborted();

		if (exitCode !== 0 || refused) {
			const errors = log.split("\n").filter((line) => /\[(?:error|fatal|panic)\]/u.test(line));

			throw new Error(`ffmpeg failed: ${errors.join("\n")}`, {
				cause: refused,
			});
		}

		/** ffmpeg logs every stretch of silence it fills a gap with, in samples. */
		const filled = log.matchAll(/adding (?<samples>\d+) audio samples of silence/gu);

		const missingSamples = filled.reduce(
			(total, { groups }) => total + Number(defined(groups?.["samples"])),
			0,
		);

		return {
			downloaded,
			missingSeconds: missingSamples / sampleRate,
			wav: await output,
		};
	} finally {
		listening.abort();
	}
};
