import path from "node:path";

import { attempt, minute, second } from "@sora/shared";
import { z } from "zod";

import { config } from "../../config";
import { heavyWork } from "../../heavy-work";
import type { Finished } from "../../heavy-work";
import type { SpokenWord } from "./refine";
import { TranscriptionError } from "./transcription-error";

/**
 * What `whisper-cli --output-json-full` writes, as far as it is read: each
 * token of each segment, with where dynamic time warping (`--dtw`) puts it,
 * in hundredths of a second, or -1 for none.
 */
const TranscriptSchema = z.object({
	transcription: z.array(
		z.object({
			tokens: z.array(
				z.object({
					t_dtw: z.number(),
					text: z.string(),
				}),
			),
		}),
	),
});

export type Transcript = z.infer<typeof TranscriptSchema>;

/** The samples per second whisper.cpp hears audio at; audio handed to it must have this rate. */
export const sampleRate = 16_000;

/**
 * The words of a transcript, each from where it starts to where the next one
 * does. A token that begins with a space begins a word, and every other
 * token adds to the word before it; special tokens, such as `[_BEG_]`, and
 * tokens without a time are left out, and so are words without a letter or
 * digit, such as a lone `♪`.
 *
 * Dynamic time warping puts a word where its sound peaks, not where it
 * starts: in eight dubs it landed a steady 0.12 to 0.26 seconds after the
 * voice began, the median of each episode, measured against the audio at
 * 541 phrase starts. So each word starts {@link lag} earlier than it says.
 * It times only where words start, so a word ends where the next starts, and
 * lasts no longer than a long word takes to say, as a pause follows it.
 */
export const spokenWords = (transcript: Transcript): SpokenWord[] => {
	/** How long after the voice begins dynamic time warping puts a word, in seconds. */
	const lag = 0.2;

	/** The longest a word lasts, in seconds, when a pause follows it. */
	const longestWord = 0.6;

	/** The shortest a word lasts, in seconds, so two words timed alike still take time. */
	const shortestWord = 0.05;

	const words: {
		start: number;
		text: string;
	}[] = [];

	for (const token of transcript.transcription.flatMap((segment) => segment.tokens)) {
		if (token.text.startsWith("[_") || token.t_dtw < 0) {
			continue;
		}

		const previous = words.at(-1);

		if (previous && !token.text.startsWith(" ")) {
			previous.text += token.text;

			continue;
		}

		words.push({
			start: Math.max(0, token.t_dtw / 100 - lag),
			text: token.text.trim(),
		});
	}

	return words
		.values()
		.map((word, index) => ({
			end: Math.max(
				word.start + shortestWord,
				Math.min(words[index + 1]?.start ?? Number.POSITIVE_INFINITY, word.start + longestWord),
			),
			start: word.start,
			text: word.text,
		}))
		.filter((word) => /[\p{L}\p{N}]/u.test(word.text))
		.toArray();
};

/**
 * whisper.cpp's `whisper-cli` with the English-only small model, which
 * hears a dub's English speech and times each word by dynamic time warping.
 * It reads the audio from its standard input and writes the transcript to
 * its standard output, so nothing of either is written to disk.
 *
 * It runs only on a graphics card: the image carries no software Vulkan
 * driver, and a machine where whisper.cpp finds no card does not listen to
 * dubs at all, rather than holding both processors for many minutes an
 * episode.
 */
class Whisper {
	/** The executable, next to the model; `null` where it is not set up. */
	readonly #binary: string | null;

	constructor(binary: string | null) {
		this.#binary = binary;
	}

	/**
	 * The words said in `wav`, a WAV file at {@link sampleRate}, in order and
	 * timed on its timeline; see {@link spokenWords}. Waits, and pauses, while
	 * the machine's battery cannot carry it; see {@link heavyWork}.
	 *
	 * `signal` gives up on it, waiting or running.
	 *
	 * @throws {TranscriptionError} when whisper.cpp is not set up, fails, runs
	 *   too long, or writes something other than a transcript.
	 * @throws {Error} the signal's reason, once `signal` is aborted.
	 */
	async transcribe(wav: Uint8Array, signal?: AbortSignal): Promise<SpokenWord[]> {
		/**
		 * A 24-minute episode takes about three and a half minutes on the
		 * homelab's graphics card, so this only catches whisper.cpp hanging.
		 * Counts only the time it runs; see {@link heavyWork}.
		 */
		const timeoutMs = 5 * minute + (wav.length / (sampleRate * 2)) * second;

		const finished = await heavyWork.run(this.#command(["--no-prints"]), {
			input: wav,
			signal,
			timeoutMs,
		});

		const output = Whisper.#output(finished);

		const json = attempt(() => JSON.parse(output));

		if (json.error) {
			throw new TranscriptionError("whisper.cpp wrote something other than JSON", {
				cause: json.error,
			});
		}

		const transcript = TranscriptSchema.safeParse(json.data);

		if (!transcript.success) {
			throw new TranscriptionError("whisper.cpp wrote something other than a transcript", {
				cause: transcript.error,
			});
		}

		return spokenWords(transcript.data);
	}

	/**
	 * Transcribes a second of silence to tell whether this machine can listen
	 * to dubs at all: whether whisper.cpp is set up and runs on a graphics
	 * card. It loads the model, which takes a few seconds, once its turn comes
	 * and the battery allows it; see {@link heavyWork}. `signal` gives up on it.
	 *
	 * @throws {TranscriptionError} when it is not set up, finds no graphics
	 *   card, or fails.
	 * @throws {Error} the signal's reason, once `signal` is aborted.
	 */
	async test(signal?: AbortSignal) {
		const timeoutMs = 2 * minute;

		/** The bytes of a WAV header with nothing but its format and data chunks. */
		const headerSize = 44;

		// A second of silence: one channel of 16-bit samples.
		const dataSize = sampleRate * 2;
		const silence = new Uint8Array(headerSize + dataSize);
		const view = new DataView(silence.buffer);
		const text = new TextEncoder();

		silence.set(text.encode("RIFF"), 0);
		view.setUint32(4, headerSize - 8 + dataSize, true);
		silence.set(text.encode("WAVEfmt "), 8);
		view.setUint32(16, 16, true);
		// PCM, one channel, the sample rate, bytes a second, bytes a sample, bits a sample.
		view.setUint16(20, 1, true);
		view.setUint16(22, 1, true);
		view.setUint32(24, sampleRate, true);
		view.setUint32(28, sampleRate * 2, true);
		view.setUint16(32, 2, true);
		view.setUint16(34, 16, true);
		silence.set(text.encode("data"), 36);
		view.setUint32(40, dataSize, true);

		const finished = await heavyWork.run(this.#command([]), {
			input: silence,
			signal,
			timeoutMs,
		});

		Whisper.#output(finished);

		const { stderr } = finished;

		// whisper.cpp says which backend it runs on, and falls back to the
		// processors when it finds no graphics card.
		if (!/using \S+ backend/u.test(stderr) || /no GPU found/iu.test(stderr)) {
			throw new TranscriptionError(
				`whisper.cpp finds no graphics card: ${stderr.trim().split("\n").slice(-3).join(" ")}`,
			);
		}
	}

	/**
	 * `whisper-cli` reading WAV from its standard input and writing the
	 * full JSON transcript to its standard output, with `extra` options.
	 *
	 * Dynamic time warping needs flash attention off, or whisper.cpp quietly
	 * leaves it out. Voice activity detection stays off: with it, times count
	 * from the audio it kept, and more words are misheard.
	 *
	 * @throws {TranscriptionError} when `WHISPER_BINARY` is not set.
	 */
	#command(extra: string[]) {
		/** The processors the scheduler may use; the graphics card does the rest. */
		const threads = 2;

		if (!this.#binary) {
			throw new TranscriptionError("WHISPER_BINARY is not set");
		}

		return [
			this.#binary,
			"--model",
			path.join(path.dirname(this.#binary), "ggml-small.en.bin"),
			"--language",
			"en",
			"--threads",
			String(threads),
			"--dtw",
			"small.en",
			"--no-flash-attn",
			"--output-json-full",
			"--output-file",
			"-",
			"--file",
			"-",
			...extra,
		];
	}

	/**
	 * What whisper.cpp wrote to its standard output, once it exited well.
	 *
	 * @throws {TranscriptionError} when it ran too long or failed.
	 */
	static #output(finished: Finished) {
		if (finished.timedOut) {
			throw new TranscriptionError("whisper.cpp ran too long");
		}

		if (finished.code !== 0) {
			throw new TranscriptionError(
				`whisper.cpp failed with ${finished.code}: ${finished.stderr.trim().split("\n").at(-1)}`,
			);
		}

		return finished.stdout;
	}
}

/** The whisper.cpp `WHISPER_BINARY` names. */
export const whisper = new Whisper(config.whisperBinary);
