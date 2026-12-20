import { attempt, sequence } from "@sora/shared";
import { and, desc, eq, or, sql } from "drizzle-orm";
import type { Task } from "graphile-worker";

import { db } from "../../database/client";
import { animeSearch } from "../../database/schema/catalog";
import { series, titleArtwork, titleImage } from "../../database/schema/series";
import { worthFeaturing, minBackdropSize } from "../../library/featured/featured";
import { artwork } from "../../series/artwork";
import { collage } from "../../series/collage";

/** The graphile-worker task that stores the images of titles the home page may feature. */
export const storeImagesTask = "store-featured-images";

export const storeImages: Task = async (_payload, helpers) => {
	/** Titles stored per run; each takes a few TMDB requests. */
	const titlesPerRun = 10;

	const rows = await db
		.select({
			id: series.id,
		})
		.from(series)
		.innerJoin(animeSearch, eq(animeSearch.anilistId, series.anilistId))
		.leftJoin(titleArtwork, eq(titleArtwork.key, series.key))
		.where(
			and(
				or(
					sql`${titleArtwork.imagesFetchedAt} is null`,
					sql`exists (
						select 1 from ${titleImage}
						where ${titleImage.key} = ${series.key}
							and ${titleImage.type} = 'backdrop'
							and ${titleImage.language} is null
							and ${titleImage.width} >= ${minBackdropSize.width}
							and ${titleImage.height} >= ${minBackdropSize.height}
							and ${titleImage.isCollage} is null
					)`,
				),
				worthFeaturing(new Date()),
			),
		)
		.orderBy(desc(animeSearch.popularity))
		.limit(titlesPerRun);

	await sequence.all(rows, async ({ id }) => {
		const { data, error } = await attempt(artwork.images(id));

		if (error) {
			helpers.logger.warn(`Storing the images of ${id} failed: ${error.message}`);

			return;
		}

		const clean = data.filter(
			(image) =>
				image.type === "backdrop" &&
				!image.upscaled &&
				image.language === null &&
				image.width >= minBackdropSize.width &&
				image.height >= minBackdropSize.height,
		);

		await sequence.all(clean, async (image) => {
			const looked = await attempt(collage.test(image.url));

			if (looked.error) {
				helpers.logger.warn(`Looking at ${image.url} failed: ${looked.error.message}`);

				return;
			}

			await db
				.update(titleImage)
				.set({
					isCollage: looked.data,
				})
				.where(
					and(
						eq(titleImage.type, "backdrop"),
						eq(titleImage.url, image.url),
						sql`${titleImage.key} = (select ${series.key} from ${series} where ${series.id} = ${id})`,
					),
				);
		});
	});
};
