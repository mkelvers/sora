import { eq } from "drizzle-orm";

import { db } from "../database/client";
import { titleBackdropUpscale } from "../database/schema/series";

/** Where the web app serves an upscaled backdrop; see {@link upscaledBackdropUrl}. */
const upscaledBackdropPath = "/api/backdrops/";

export const upscaledBackdropUrl = (id: string) => `${upscaledBackdropPath}${id}`;

export const upscaleIdOf = (url: string) => {
	if (url.startsWith(upscaledBackdropPath)) {
		return url.slice(upscaledBackdropPath.length);
	}

	return null;
};

export const getUpscaledBackdrop = async (id: string): Promise<Uint8Array | null> => {
	const [row] = await db
		.select({
			image: titleBackdropUpscale.image,
		})
		.from(titleBackdropUpscale)
		.where(eq(titleBackdropUpscale.id, id))
		.limit(1);

	return row?.image ?? null;
};
