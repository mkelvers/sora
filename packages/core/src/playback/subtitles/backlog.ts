import { and, eq, ne, sql } from "drizzle-orm";

import { db, sqlConnection } from "../../database/client";
import { dubTranscription } from "../../database/schema/playback";
import { nextTranscription, streaming } from "./sql/backlog.generated";

/**
 * `unmatched` means the dub has its own dialogue, the scripts differ, or there are too few
 * lines. `failed` is tried again later.
 */
export type TranscriptionOutcome = "retimed" | "unmatched" | "failed";

/** A dub episode to listen to; see {@link backlog.next}. */
export interface DueEpisode {
	seriesId: string;
	episode: number;
	/**
	 * It belongs to a series someone plays in dub, so it may be listened to
	 * while someone streams.
	 */
	played: boolean;
}

/** Every dub episode still to be listened to, worked through one at a time. */
export const backlog = {
	async forget(episode: { seriesId: string; episode: number }) {
		await db
			.delete(dubTranscription)
			.where(
				and(
					eq(dubTranscription.seriesId, episode.seriesId),
					eq(dubTranscription.episode, episode.episode),
					ne(dubTranscription.outcome, "failed"),
				),
			);
	},

	async next(): Promise<DueEpisode | null> {
		const [row] = await nextTranscription.run(
			{
				streaming: await backlog.streaming(),
			},
			sqlConnection,
		);

		return row ?? null;
	},

	async record(
		episode: {
			seriesId: string;
			episode: number;
		},
		outcome: TranscriptionOutcome,
	) {
		let failures = sql`0`;

		if (outcome === "failed") {
			failures = sql`${dubTranscription.failures} + 1`;
		}

		await db
			.insert(dubTranscription)
			.values({
				attemptedAt: new Date(),
				episode: episode.episode,
				failures: Number(outcome === "failed"),
				outcome,
				seriesId: episode.seriesId,
			})
			.onConflictDoUpdate({
				set: {
					attemptedAt: new Date(),
					failures,
					outcome,
				},
				target: [dubTranscription.seriesId, dubTranscription.episode],
			});
	},

	async streaming() {
		const [row] = await streaming.run(undefined, sqlConnection);

		return row?.streaming ?? false;
	},
};
