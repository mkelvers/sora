import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { minute, second } from "@sora/shared";
import sharp from "sharp";

import { config } from "../config";
import { heavyWork } from "../heavy-work";
import type { Finished } from "../heavy-work";
import { UpscaleError } from "./upscale-error";

/**
 * Checks that `upscaled`, brought back to the size of `original`, still
 * shows it everywhere. A piece the graphics card was reset in comes back
 * black or scrambled while the upscaler reports success, so the pictures are
 * compared in blocks, and one block far off is enough to refuse it.
 *
 * @throws {UpscaleError} when a block differs more than an upscale ever does.
 */
export const compare = async (original: Uint8Array, upscaled: Uint8Array) => {
	/** The side of the square blocks compared, in the original's pixels: half an upscaled piece. */
	const blockSize = 32;

	/**
	 * The largest average difference in brightness, out of 255, a block may
	 * have. Good upscales of real backdrops differ by at most 27 in their worst
	 * block, where the upscaler redraws bright edges; a broken piece differs
	 * by 54 or more.
	 */
	const largestDifference = 40;

	const { data: before, info } = await sharp(original).greyscale().raw().toBuffer({
		resolveWithObject: true,
	});

	const { height, width } = info;

	const after = await sharp(upscaled)
		.resize({
			height,
			kernel: "lanczos3",
			width,
		})
		.greyscale()
		.raw()
		.toBuffer();

	for (let top = 0; top < height; top += blockSize) {
		for (let left = 0; left < width; left += blockSize) {
			const bottom = Math.min(top + blockSize, height);
			const right = Math.min(left + blockSize, width);
			let total = 0;

			for (let y = top; y < bottom; y += 1) {
				for (let x = left; x < right; x += 1) {
					const pixel = y * width + x;
					total += Math.abs((after[pixel] ?? 0) - (before[pixel] ?? 0));
				}
			}

			const difference = total / ((bottom - top) * (right - left));

			if (difference > largestDifference) {
				throw new UpscaleError(
					`The upscaled picture is broken at ${left}×${top}: it differs by ${Math.round(difference)} there`,
				);
			}
		}
	}
};

/**
 * `realesrgan-ncnn-vulkan` with `realesrgan-x4plus-anime`, Real-ESRGAN's model
 * trained on anime art, which redraws the lines and edges a soft or
 * compressed picture lost and clears JPEG blocks and noise, but paints fine
 * texture, such as hatching, a little flatter. The lighter
 * `realesr-animevideov3` sharpened the blocks and noise along with the
 * picture.
 *
 * It runs only on a graphics card: the image carries no software Vulkan
 * driver, so on a machine without one it fails rather than holding every
 * processor for an hour.
 */
class Upscaler {
	/** The executable, next to its `models` folder; `null` where it is not set up. */
	readonly #binary: string | null;

	constructor(binary: string | null) {
		this.#binary = binary;
	}

	/**
	 * Upscales a picture to a PNG four times larger. Waits, and pauses, while
	 * the machine's battery cannot carry it; see {@link heavyWork}.
	 *
	 * @throws {UpscaleError} when the upscaler is not set up, fails, or returns a broken picture.
	 */
	async upscale(picture: Uint8Array): Promise<Uint8Array> {
		/**
		 * A 1080p picture takes about two and a half minutes on the homelab's
		 * graphics card, so this only catches an upscaler that hangs. Counts only
		 * the time it runs; see {@link heavyWork}.
		 */
		const timeoutMinutes = 15;

		return await this.#run(
			picture,
			async (command) => await heavyWork.run(command, timeoutMinutes * minute),
		);
	}

	/**
	 * Upscales a small test picture straight away, without waiting on the
	 * battery, to tell whether this machine can upscale at all: whether the
	 * upscaler is set up and a graphics card runs it correctly. It takes about
	 * a second.
	 *
	 * @throws {UpscaleError} saying why it cannot.
	 */
	async test() {
		/** The test picture's side, in pixels: four of the upscaler's pieces. */
		const side = 128;

		const timeoutMs = 60 * second;

		const pixels = new Uint8Array(side * side * 3);

		for (let y = 0; y < side; y += 1) {
			for (let x = 0; x < side; x += 1) {
				const offset = (y * side + x) * 3;
				pixels[offset] = x * 2;
				pixels[offset + 1] = y * 2;
				pixels[offset + 2] = 255 - x - y;
			}
		}

		const picture = await sharp(pixels, {
			raw: {
				channels: 3,
				height: side,
				width: side,
			},
		})
			.png()
			.toBuffer();

		await this.#run(picture, async (command) => {
			const signal = AbortSignal.timeout(timeoutMs);

			const child = Bun.spawn(command, {
				signal,
				stderr: "pipe",
				stdin: "ignore",
				stdout: "pipe",
			});

			const [stdout, stderr, code] = await Promise.all([
				new Response(child.stdout).text(),
				new Response(child.stderr).text(),
				child.exited,
			]);

			return {
				code,
				stderr,
				stdout,
				timedOut: signal.aborted,
			};
		});
	}

	/**
	 * Runs the upscaler on `picture` through `start`, and returns the PNG four
	 * times larger once {@link compare} finds nothing broken in it.
	 *
	 * @throws {UpscaleError} when `REALESRGAN_BINARY` is not set, the upscaler
	 *   fails or runs too long, or its picture is broken.
	 */
	async #run(
		picture: Uint8Array,
		start: (command: string[]) => Promise<Finished>,
	): Promise<Uint8Array> {
		/**
		 * The size of the square pieces the picture is upscaled in, in its own
		 * pixels. The graphics card upscales one piece per job, and the kernel
		 * resets it when a job runs longer than a few seconds; the upscaler then
		 * still exits 0 with that piece broken. On the homelab's Radeon Vega 8,
		 * 192 and larger are reset, 128 is not, and 64 leaves four times that
		 * margin for a card slowed by heat, at 140 s rather than 124 s for 1080p.
		 */
		const tileSize = 64;

		if (!this.#binary) {
			throw new UpscaleError("REALESRGAN_BINARY is not set");
		}

		const folder = await mkdtemp(path.join(tmpdir(), "sora-upscale-"));

		try {
			const input = path.join(folder, "in");
			const output = path.join(folder, "out.png");
			await writeFile(input, picture);

			const finished = await start([
				this.#binary,
				"-i",
				input,
				"-o",
				output,
				"-n",
				"realesrgan-x4plus-anime",
				"-s",
				"4",
				"-t",
				String(tileSize),
				"-f",
				"png",
				"-m",
				path.join(path.dirname(this.#binary), "models"),
			]);

			if (finished.timedOut) {
				throw new UpscaleError("Upscaling ran too long");
			}

			if (finished.code !== 0) {
				throw new UpscaleError(`Upscaling failed: ${finished.stderr.trim().split("\n").at(-1)}`);
			}

			const upscaled = await readFile(output);
			await compare(picture, upscaled);

			return upscaled;
		} finally {
			await rm(folder, {
				force: true,
				recursive: true,
			});
		}
	}
}

/** The upscaler `REALESRGAN_BINARY` names. */
export const upscaler = new Upscaler(config.realesrganBinary);
