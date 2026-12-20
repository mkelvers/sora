import { and, eq } from "drizzle-orm";

import { db } from "../../database/client";
import { seriesRating } from "../../database/schema/library";
import type { Rating } from "../../models/library";
import { titles } from "../../series/queries";

export const ratings = {
	async get(userId: string, seriesId: string): Promise<Rating> {
		const [row] = await db
			.select({
				rating: seriesRating.rating,
			})
			.from(seriesRating)
			.where(and(eq(seriesRating.userId, userId), eq(seriesRating.seriesId, seriesId)))
			.limit(1);

		return {
			rating: row?.rating ?? null,
		};
	},

	async remove(userId: string, seriesId: string) {
		await db
			.delete(seriesRating)
			.where(and(eq(seriesRating.userId, userId), eq(seriesRating.seriesId, seriesId)));
	},

	async set(userId: string, seriesId: string, rating: number) {
		await titles.assertExists(seriesId);
		await db
			.insert(seriesRating)
			.values({
				rating,
				seriesId,
				userId,
			})
			.onConflictDoUpdate({
				set: {
					ratedAt: new Date(),
					rating,
				},
				target: [seriesRating.userId, seriesRating.seriesId],
			});
	},
};
