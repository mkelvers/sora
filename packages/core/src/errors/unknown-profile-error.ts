import { CoreError } from "./core-error";

export class UnknownProfileError extends CoreError {
	readonly profileId: string;

	constructor(profileId: string) {
		super("PROFILE_NOT_FOUND", `Profile ${profileId} does not exist`);
		this.name = "UnknownProfileError";
		this.profileId = profileId;
	}
}
