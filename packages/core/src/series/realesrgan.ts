import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { minute, second } from "@sora/shared";
import sharp from "sharp";

import { config } from "../config";
import { heavyWork } from "../heavy-work";
import { UpscaleError } from "./upscale-error";

export const assertUndamaged = async (original: Uint8Array, upscaled: Uint8Array) => {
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

class Upscaler {
	/** The executable, next to its `models` folder; `null` where it is not set up. */
	readonly #binary: string | null;

	constructor(binary: string | null) {
		this.#binary = binary;
	}

	async upscale(picture: Uint8Array): Promise<Uint8Array> {
		/**
		 * A 1080p picture takes about two and a half minutes on the homelab's
		 * graphics card, so this only catches an upscaler that hangs. Counts only
		 * the time it runs; see {@link heavyWork}.
		 */
		const timeoutMinutes = 15;

		return await this.#run(picture, {
			timeoutMs: timeoutMinutes * minute,
		});
	}

	async test(signal?: AbortSignal) {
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

		await this.#run(picture, {
			signal,
			timeoutMs,
		});
	}

	async #run(
		picture: Uint8Array,
		options: {
			timeoutMs: number;
			signal?: AbortSignal;
		},
	): Promise<Uint8Array> {
		/**
		 * Pixels. The kernel resets the card when a piece takes too long: on the homelab's Vega
		 * 8, 192 fails and 128 works.
		 * 64 leaves margin for a card slowed by heat.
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

			const finished = await heavyWork.run(
				[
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
				],
				options,
			);

			if (finished.timedOut) {
				throw new UpscaleError("Upscaling ran too long");
			}

			if (finished.code !== 0) {
				throw new UpscaleError(`Upscaling failed: ${finished.stderr.trim().split("\n").at(-1)}`);
			}

			const upscaled = await readFile(output);
			await assertUndamaged(picture, upscaled);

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
