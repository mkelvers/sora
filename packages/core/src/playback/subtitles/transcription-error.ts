/** Hearing what a dub says failed: whisper.cpp is not set up, cannot use a graphics card, or failed. */
export class TranscriptionError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "TranscriptionError";
	}
}
