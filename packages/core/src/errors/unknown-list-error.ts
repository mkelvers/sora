import { CoreError } from "./core-error";

export class UnknownListError extends CoreError {
	constructor(listId: string) {
		super("LIST_NOT_FOUND", `List ${listId} does not exist`);
		this.name = "UnknownListError";
	}
}
