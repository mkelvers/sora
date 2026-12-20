import { CoreError } from "./core-error";

/** One provider's reason for not serving a stream. */
export interface ProviderAttempt {
	provider: string;
	reason: string;
}

export class PlaybackUnavailableError extends CoreError {
	readonly attempts: readonly ProviderAttempt[];

	constructor(seriesId: string, episode: number, attempts: readonly ProviderAttempt[]) {
		super("PLAYBACK_UNAVAILABLE", `No provider could play series ${seriesId} episode ${episode}`);
		this.name = "PlaybackUnavailableError";
		this.attempts = attempts;
	}
}
