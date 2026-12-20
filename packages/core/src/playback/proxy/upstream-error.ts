import { CoreError } from "../../errors";

export class StreamUpstreamError extends CoreError {
	readonly status: number | null;

	constructor(message: string, status: number | null, options?: ErrorOptions) {
		super("UPSTREAM_UNAVAILABLE", message, options);
		this.name = "StreamUpstreamError";
		this.status = status;
	}
}
