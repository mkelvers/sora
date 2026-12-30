import { attempt, sequence } from "@sora/shared";
import { and, eq, exists, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { AnyColumn } from "drizzle-orm";
import sharp from "sharp";

import { db } from "../database/client";
import { series, titleArtwork, titleBackdropUpscale, titleImage } from "../database/schema/series";
import type { UpscaleStatus } from "../database/schema/series";
import { InvalidInputError, UnknownSeriesError } from "../errors";
import type { UpscaleState } from "../models/series";
import { hasLiveUpscale, isUpscaling, requestUpscale } from "../scheduler/queue";
import { collage } from "./collage";
import { trueWidth } from "./detail";
import { edges } from "./edges";
import { upscaler } from "./realesrgan";
import { upscaledBackdropUrl } from "./upscaled-backdrop";

/** Raise this when the upscaling changes. The scheduler then makes every older upscale again. */
const currentMethod = 3;

export const statusesOf = async (key: string) => {
	const rows = await db
		.select({
			height: titleBackdropUpscale.height,
			id: titleBackdropUpscale.id,
			sourceUrl: titleBackdropUpscale.sourceUrl,
			status: sql<UpscaleState>`case
				when ${titleBackdropUpscale.status} <> 'pending' then ${titleBackdropUpscale.status}
				when ${isUpscaling(titleBackdropUpscale.id)} then 'upscaling'
				when ${hasLiveUpscale(titleBackdropUpscale.id)} then 'queued'
				else 'failed'
			end`,
			width: titleBackdropUpscale.width,
		})
		.from(titleBackdropUpscale)
		.where(eq(titleBackdropUpscale.key, key));

	return new Map(rows.map((row) => [row.sourceUrl, row]));
};

class Upscale {
	readonly #id: string;
	readonly #key: string;
	readonly #sourceUrl: string;

	constructor(id: string, key: string, sourceUrl: string) {
		this.#id = id;
		this.#key = key;
		this.#sourceUrl = sourceUrl;
	}

	#showsOriginal() {
		// A default backdrop may be stored in another of TMDB's sizes.
		const isOriginal = (url: AnyColumn) =>
			sql`split_part(${url}, '/', -1) = split_part(${this.#sourceUrl}, '/', -1)`;

		return or(
			isOriginal(titleArtwork.backdropUrlOverride),
			and(
				isNull(titleArtwork.backdropUrlOverride),
				// Series sharing the title's artwork can each have their own default.
				exists(
					db
						.select({
							id: series.id,
						})
						.from(series)
						.where(and(eq(series.key, this.#key), isOriginal(series.backdropUrl))),
				),
			),
		);
	}

	async keep(
		picture: { image: Buffer; width: number; height: number },
		options: { isRemake: boolean },
	) {
		let isReplaced = this.#showsOriginal();

		// Nobody asked for a remake, so it never replaces a default backdrop.
		if (options.isRemake) {
			isReplaced = inArray(titleArtwork.backdropUrlOverride, [
				this.#sourceUrl,
				upscaledBackdropUrl(this.#id),
			]);
		}

		const kept = await db.transaction(async (tx) => {
			const [row] = await tx
				.update(titleBackdropUpscale)
				.set({
					failure: null,
					height: picture.height,
					// A URL's picture is cached forever, so a new picture needs a new ID.
					id: sql`gen_random_uuid()`,
					image: picture.image,
					method: currentMethod,
					status: "done" satisfies UpscaleStatus,
					width: picture.width,
				})
				.where(eq(titleBackdropUpscale.id, this.#id))
				.returning({
					id: titleBackdropUpscale.id,
				});

			if (!row) {
				return null;
			}

			const url = upscaledBackdropUrl(row.id);

			const chosen = await tx
				.update(titleArtwork)
				.set({
					backdropUrlOverride: url,
				})
				.where(and(eq(titleArtwork.key, this.#key), isReplaced))
				.returning({
					key: titleArtwork.key,
				});

			return {
				chosen: chosen.length > 0,
				url,
			};
		});

		if (kept?.chosen) {
			await edges.store(kept.url);
		}

		return kept !== null;
	}

	async markCurrent() {
		await db
			.update(titleBackdropUpscale)
			.set({
				method: currentMethod,
			})
			.where(eq(titleBackdropUpscale.id, this.#id));
	}

	async choose() {
		const url = upscaledBackdropUrl(this.#id);

		const chosen = await db
			.update(titleArtwork)
			.set({
				backdropUrlOverride: url,
			})
			.where(and(eq(titleArtwork.key, this.#key), this.#showsOriginal()))
			.returning({
				key: titleArtwork.key,
			});

		if (chosen.length > 0) {
			await edges.store(url);
		}
	}

	async fail(failure: string) {
		await db
			.update(titleBackdropUpscale)
			.set({
				failure,
				status: sql<UpscaleStatus>`case when ${titleBackdropUpscale.status} = 'done' then 'done' else 'failed' end`,
			})
			.where(eq(titleBackdropUpscale.id, this.#id));
	}

	async lookAtOriginal() {
		const key = this.#key;
		const sourceUrl = this.#sourceUrl;

		const [image] = await db
			.select({
				isCollage: titleImage.isCollage,
			})
			.from(titleImage)
			.where(
				and(
					eq(titleImage.key, key),
					eq(titleImage.type, "backdrop"),
					eq(titleImage.url, sourceUrl),
				),
			)
			.limit(1);

		if (!image || image.isCollage !== null) {
			return;
		}

		// An upscale can reach 4K from a smaller original, which the home page never looked
		// at.
		const { data, error } = await attempt(collage.test(sourceUrl));

		if (error) {
			console.warn(`Could not look at ${sourceUrl}: ${error.message}`);

			return;
		}

		await db
			.update(titleImage)
			.set({
				isCollage: data,
			})
			.where(
				and(
					eq(titleImage.key, key),
					eq(titleImage.type, "backdrop"),
					eq(titleImage.url, sourceUrl),
				),
			);
	}
}

export const upscales = {
	async remakeOutdated() {
		const outdated = await db
			.select({
				id: titleBackdropUpscale.id,
			})
			.from(titleBackdropUpscale)
			.where(
				and(
					eq(titleBackdropUpscale.status, "done"),
					lt(titleBackdropUpscale.method, currentMethod),
				),
			);

		await sequence.all(outdated, ({ id }) =>
			db.transaction((tx) =>
				requestUpscale(
					tx,
					{
						id,
					},
					{
						newAttempt: false,
						remake: true,
					},
				),
			),
		);
	},

	async request(id: string, url: string) {
		const [row] = await db
			.select({
				key: series.key,
			})
			.from(series)
			.where(eq(series.id, id))
			.limit(1);

		if (!row) {
			throw new UnknownSeriesError(id);
		}

		const [image] = await db
			.select({
				width: titleImage.width,
			})
			.from(titleImage)
			.where(
				and(eq(titleImage.key, row.key), eq(titleImage.type, "backdrop"), eq(titleImage.url, url)),
			)
			.limit(1);

		if (!image) {
			throw new InvalidInputError("That is not one of the title's backdrops");
		}

		const readyId = await db.transaction(async (tx) => {
			// ON CONFLICT locks the existing row even when setWhere skips the update.
			// A competing request must wait for this transaction's job to commit.
			const [stored] = await tx
				.insert(titleBackdropUpscale)
				.values({
					key: row.key,
					sourceUrl: url,
				})
				.onConflictDoUpdate({
					set: {
						failure: null,
						status: "pending",
					},
					setWhere: eq(titleBackdropUpscale.status, "failed"),
					target: [titleBackdropUpscale.key, titleBackdropUpscale.sourceUrl],
				})
				.returning({ id: titleBackdropUpscale.id });

			if (stored) {
				await requestUpscale(
					tx,
					{
						id: stored.id,
					},
					{
						newAttempt: true,
						remake: false,
					},
				);

				return;
			}

			const [existing] = await tx
				.select({
					id: titleBackdropUpscale.id,
					status: titleBackdropUpscale.status,
				})
				.from(titleBackdropUpscale)
				.where(and(eq(titleBackdropUpscale.key, row.key), eq(titleBackdropUpscale.sourceUrl, url)))
				.limit(1);

			if (existing?.status === "pending") {
				await requestUpscale(
					tx,
					{
						id: existing.id,
					},
					{
						newAttempt: false,
						remake: false,
					},
				);
			}

			if (existing?.status === "done") {
				return existing.id;
			}
		});

		if (readyId) {
			await new Upscale(readyId, row.key, url).choose();
		}
	},

	async run(id: string) {
		/** JPEG quality an upscaled backdrop is stored at. */
		const storedQuality = 92;

		/**
		 * The widest an upscaled backdrop is kept: 4K, which is as sharp as a screen
		 * shows it. The upscaler makes it larger than that, and bringing it back
		 * down is what removes what blur is left.
		 */
		const maxUpscaledWidth = 3840;

		/**
		 * The widest a picture is upscaled from: 1080p, which the upscaler makes
		 * twice {@link maxUpscaledWidth}. A picture with more detail is shrunk to
		 * this first. Upscaling from wider costs the graphics card four times as
		 * long, and what it would keep is mostly compression noise, which the
		 * upscaler clears anyway.
		 */
		const maxSourceWidth = 1920;

		const [row] = await db
			.select({
				key: titleBackdropUpscale.key,
				method: titleBackdropUpscale.method,
				sourceUrl: titleBackdropUpscale.sourceUrl,
				status: titleBackdropUpscale.status,
			})
			.from(titleBackdropUpscale)
			.where(eq(titleBackdropUpscale.id, id))
			.limit(1);

		if (!row) {
			return;
		}

		const isOutdated = row.status === "done" && row.method < currentMethod;

		if (row.status !== "pending" && !isOutdated) {
			return;
		}

		const job = new Upscale(id, row.key, row.sourceUrl);

		try {
			const response = await fetch(row.sourceUrl, {
				signal: AbortSignal.timeout(30_000),
			});

			if (!response.ok) {
				await job.fail(`TMDB answered ${response.status}`);

				return;
			}

			const original = new Uint8Array(await response.arrayBuffer());
			const detailWidth = await trueWidth(original);

			// Method 2 upscaled a picture with up to 1080p of detail exactly as
			// this does, so that picture is kept rather than made again.
			const isUnchanged = isOutdated && row.method === 2 && detailWidth <= maxSourceWidth;

			if (isUnchanged) {
				await job.markCurrent();

				return;
			}

			const source = await sharp(original)
				.resize({
					kernel: "lanczos3",
					width: Math.min(detailWidth, maxSourceWidth),
				})
				.png()
				.toBuffer();

			const png = await upscaler.upscale(source);

			const { data, info } = await sharp(png)
				.resize({
					kernel: "lanczos3",
					width: maxUpscaledWidth,
					withoutEnlargement: true,
				})
				.jpeg({
					mozjpeg: true,
					quality: storedQuality,
				})
				.toBuffer({
					resolveWithObject: true,
				});

			const kept = await job.keep(
				{
					height: info.height,
					image: data,
					width: info.width,
				},
				{
					isRemake: isOutdated,
				},
			);

			if (!kept) {
				return;
			}
		} catch (error) {
			let failure = "Upscaling failed";

			if (error instanceof Error) {
				failure = error.message;
			}

			await job.fail(failure);

			return;
		}

		await job.lookAtOriginal();
	},
};
