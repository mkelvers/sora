import { CoreError } from "./core-error";

export class UnknownEpisodeError extends CoreError {
	constructor(seriesId: string, episode: number) {
		super("EPISODE_NOT_FOUND", `Series ${seriesId} has no playable episode ${episode}`);
		this.name = "UnknownEpisodeError";
	}
}
