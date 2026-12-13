import { createHash } from "node:crypto";

import { day } from "@sora/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "../../database/client";
import { subtitleRefinement } from "../../database/schema/playback";
import type { Refinement } from "./refine";

/**
 * What identifies one dub and the sub its subtitles come from. Stream URLs
 * expire and hosts rotate, but a stream's path stays the same.
 */
export const refinementKey = (subPlaylistUrl: string, dubPlaylistUrl: string) =>
	createHash("sha256")
		.update(`${new URL(dubPlaylistUrl).pathname}\n${new URL(subPlaylistUrl).pathname}`)
		.digest("hex")
		.slice(0, 32);

/** What is stored for a pair, or `null` when it was never tried. */
export const getRefinement = async (key: string) => {
	const [row] = await db
		.select()
		.from(subtitleRefinement)
		.where(eq(subtitleRefinement.key, key))
		.limit(1);

	if (!row) {
		return null;
	}

	/** `null` when the speech did not match the sub's script. */
	let refinement: Refinement | null = null;

	if (row.shifts && row.anchors) {
		refinement = {
			anchors: row.anchors,
			// A shift stored without a rate, as an older scheduler beside a newer
			// API writes, was found at one speed, so it reads as rate 0.
			shifts: z
				.array(
					z.object({
						from: z.number(),
						offset: z.number(),
						rate: z.number().default(0),
					}),
				)
				.parse(row.shifts),
		};
	}

	return {
		attemptedAt: row.attemptedAt,
		refinement,
	};
};

/** Whether a pair has not been listened to, or failed long enough ago to try again. */
export const isRefinementDue = (stored: Awaited<ReturnType<typeof getRefinement>>) => {
	/** How long after a failed attempt dub and sub are listened to again. */
	const retryAfterMs = 7 * day;

	return (
		!stored || (!stored.refinement && Date.now() - stored.attemptedAt.getTime() >= retryAfterMs)
	);
};

/** Stores what listening found for a pair; `null` records that the speech did not match. */
export const saveRefinement = async (key: string, refinement: Refinement | null) => {
	const row = {
		anchors: refinement?.anchors ?? null,
		attemptedAt: new Date(),
		shifts: refinement?.shifts ?? null,
	};

	await db
		.insert(subtitleRefinement)
		.values({
			key,
			...row,
		})
		.onConflictDoUpdate({
			set: row,
			target: subtitleRefinement.key,
		});
};
