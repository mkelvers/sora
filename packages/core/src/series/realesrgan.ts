import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { minute } from "@sora/shared";

import { config } from "../config";
import { heavyWork } from "../heavy-work";

/** Upscaling failed: the upscaler is not set up, or it exited with an error. */
export class UpscaleError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UpscaleError";
	}
}

/**
 * Upscales a picture to a PNG four times larger with `realesrgan-ncnn-vulkan`
 * and `realesrgan-x4plus-anime`, Real-ESRGAN's model trained on anime art. It
 * redraws the lines and edges a soft or compressed picture lost and clears
 * JPEG blocks and noise, but paints fine texture, such as hatching, a little
 * flatter. The lighter `realesr-animevideov3` sharpened the blocks and noise
 * along with the picture. Waits, and pauses, while the machine's battery
 * cannot carry it; see {@link heavyWork}.
 *
 * @throws {UpscaleError} when `REALESRGAN_BINARY` is not set or the upscaler fails.
 */
export const upscale = async (picture: Uint8Array): Promise<Uint8Array> => {
	/**
	 * Upscaling runs on a processor when there is no graphics card it can use,
	 * and a 1080p picture then takes about an hour on the homelab's two
	 * processors. So this only catches an upscaler that hangs. Counts only the
	 * time it runs; see {@link heavyWork}.
	 */
	const timeoutMinutes = 120;

	if (!config.realesrganBinary) {
		throw new UpscaleError("REALESRGAN_BINARY is not set");
	}

	const folder = await mkdtemp(path.join(tmpdir(), "sora-upscale-"));

	try {
		const input = path.join(folder, "in");
		const output = path.join(folder, "out.png");
		await writeFile(input, picture);

		const finished = await heavyWork.run(
			[
				config.realesrganBinary,
				"-i",
				input,
				"-o",
				output,
				"-n",
				"realesrgan-x4plus-anime",
				"-s",
				"4",
				"-f",
				"png",
				"-m",
				path.join(path.dirname(config.realesrganBinary), "models"),
			],
			timeoutMinutes * minute,
		);

		if (finished.timedOut) {
			throw new UpscaleError(`Upscaling ran longer than ${timeoutMinutes} minutes`);
		}

		if (finished.code !== 0) {
			throw new UpscaleError(`Upscaling failed: ${finished.stderr.trim().split("\n").at(-1)}`);
		}

		return await readFile(output);
	} finally {
		await rm(folder, {
			force: true,
			recursive: true,
		});
	}
};
