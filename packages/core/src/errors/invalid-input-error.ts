import { CoreError } from "./core-error";

export class InvalidInputError extends CoreError {
	constructor(message: string, options?: ErrorOptions) {
		super("INVALID_INPUT", message, options);
		this.name = "InvalidInputError";
	}
}
