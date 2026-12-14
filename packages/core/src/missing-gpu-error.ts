/**
 * Work that runs only on a graphics card finds none on this machine. Unlike
 * a card that fails or is busy, that holds until the machine changes.
 */
export class MissingGpuError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "MissingGpuError";
	}
}
