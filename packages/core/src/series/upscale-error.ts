/** Upscaling failed: the upscaler is not set up, has no graphics card, or returned no usable picture. */
export class UpscaleError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UpscaleError";
	}
}
