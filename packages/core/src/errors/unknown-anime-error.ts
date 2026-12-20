import { CoreError } from "./core-error";

export class UnknownAnimeError extends CoreError {
	readonly anilistId: number;

	constructor(anilistId: number) {
		super("ANIME_NOT_FOUND", `Anime ${anilistId} does not exist`);
		this.name = "UnknownAnimeError";
		this.anilistId = anilistId;
	}
}
