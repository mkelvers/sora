import { attempt } from "@sora/shared";
import type { Task } from "graphile-worker";
import { z } from "zod";

import { catalog } from "../../catalog/queries/anime";
import { UnknownAnimeError } from "../../errors";
import { getProviderUnits } from "../../playback/episodes/episodes";
import { providers } from "../../playback/providers/registry";
import { parseInput } from "../payload";

/**
 * Looks an entry up on every provider not asked yet. A failing one fails the job only after the
 * others are stored.
 */
export const lookUp: Task = async (rawPayload, helpers) => {
	const { anilistId } = parseInput(
		z.object({
			anilistId: z.number().int().positive(),
		}),
		rawPayload,
	);

	const { data, error } = await attempt(catalog.anime(anilistId), UnknownAnimeError);

	if (error) {
		helpers.logger.warn(`Anime ${anilistId} is gone from AniList; not looking up its episodes`);

		return;
	}

	const failures = await Promise.all(
		providers.map(async (provider) => {
			const { error: lookupError } = await attempt(getProviderUnits(data, provider));

			if (lookupError) {
				helpers.logger.warn(
					`Provider ${provider.id} failed for anime ${anilistId}: ${lookupError.message}`,
				);

				return [provider.id];
			}

			return [];
		}),
	);

	const failed = failures.flat();

	if (failed.length > 0) {
		throw new Error(`Looking up anime ${anilistId} failed on ${failed.join(", ")}`);
	}
};
