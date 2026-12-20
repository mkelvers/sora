import { sql } from "drizzle-orm";

import type { TrackAiringPayload } from "./queue";

export class AiringJob {
	readonly #payload: TrackAiringPayload;

	constructor(payload: TrackAiringPayload) {
		this.#payload = payload;
	}

	get key(): string {
		return `airing:${this.#payload.anilistId}`;
	}

	get json() {
		const payload = this.#payload;

		return sql`json_build_object(
    'anilistId', ${payload.anilistId}::int,
    'awaitedEpisode', ${payload.awaitedEpisode}::float8,
    'attempt', ${payload.attempt}::int
  )`;
	}
}
