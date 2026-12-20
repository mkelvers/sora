import { CoreError } from "./core-error";

export class DuplicateListError extends CoreError {
	constructor(name: string) {
		super("LIST_NAME_TAKEN", `The profile already has a list called ${name}`);
		this.name = "DuplicateListError";
	}
}
