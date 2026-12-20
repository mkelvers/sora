import { CoreError } from "./core-error";

export class StreamTokenError extends CoreError {
	constructor(reason: string) {
		super("INVALID_STREAM_TOKEN", reason);
		this.name = "StreamTokenError";
	}
}
