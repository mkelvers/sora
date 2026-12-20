import { describe, expect, test } from "bun:test";

import sharp from "sharp";

import { assertUndamaged } from "./realesrgan";
import { UpscaleError } from "./upscale-error";

const width = 256;
const height = 128;
const pixels = new Uint8Array(width * height * 3);

// A gradient with stripes, so every block has detail to assertUndamaged.
for (let y = 0; y < height; y += 1) {
	for (let x = 0; x < width; x += 1) {
		const offset = (y * width + x) * 3;
		let stripe = 0;

		if (Math.floor(x / 8) % 2 === 0) {
			stripe = 60;
		}

		pixels[offset] = x / 2 + stripe;
		pixels[offset + 1] = y + stripe;
		pixels[offset + 2] = 120 + stripe;
	}
}

const original = await sharp(pixels, {
	raw: {
		channels: 3,
		height,
		width,
	},
})
	.png()
	.toBuffer();

/** The original four times larger, as an upscaler that changed nothing would return it. */
const enlarged = await sharp(original)
	.resize({
		kernel: "lanczos3",
		width: width * 4,
	})
	.png()
	.toBuffer();

describe("assertUndamaged", () => {
	test("accepts an upscale that shows the original", async () => {
		await expect(assertUndamaged(original, enlarged)).resolves.toBeUndefined();
	});

	test("accepts an upscale softer than the original", async () => {
		const softened = await sharp(enlarged).blur(4).png().toBuffer();

		await expect(assertUndamaged(original, softened)).resolves.toBeUndefined();
	});

	test("refuses an upscale with one piece black, as a reset graphics card leaves it", async () => {
		const broken = await sharp(enlarged)
			.composite([
				{
					input: {
						create: {
							background: "#000000",
							channels: 3,
							height: 256,
							width: 256,
						},
					},
					left: 512,
					top: 256,
				},
			])
			.png()
			.toBuffer();

		await expect(assertUndamaged(original, broken)).rejects.toBeInstanceOf(UpscaleError);
	});
});
