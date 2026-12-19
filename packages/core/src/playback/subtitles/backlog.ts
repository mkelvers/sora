import { and, eq, ne, sql } from "drizzle-orm";

import { db, sqlConnection } from "../../database/client";
import { dubTranscription } from "../../database/schema/playback";
import { nextTranscription, streaming } from "./sql/backlog.generated";

/**
 * What listening to a dub episode came to:
 *
 * - `retimed`: its lines were matched to what the dub says.
 * - `unmatched`: no timing was made. The dub already has dialogue, the scripts
 *   differ, or the sub has too few lines.
 * - `failed`: it could not be streamed or heard; it is tried again later.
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
	/**
	 * Makes an episode due again whose sub or dub is now other encodes than
	 * the ones listened to, so their timings fit no stream anyone gets. An
	 * episode that failed keeps its failures and waits as before.
	 */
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

	/**
	 * The dub episode to listen to next, or `null` when none is due, in the
	 * order `backlog.sql` describes. While someone streams, only episodes of
	 * series someone plays in dub are picked.
	 */
	async next(): Promise<DueEpisode | null> {
		const [row] = await nextTranscription.run(
			{
				streaming: await backlog.streaming(),
			},
			sqlConnection,
		);

		return row ?? null;
	},

	/** Stores how listening to an episode went, counting failures in a row. */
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

	/** Whether someone is playing an episode now; see `backlog.sql`. */
	async streaming() {
		const [row] = await streaming.run(undefined, sqlConnection);

		return row?.streaming ?? false;
	},
};
