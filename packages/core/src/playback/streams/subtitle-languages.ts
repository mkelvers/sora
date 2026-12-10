import { sql } from "drizzle-orm";

import { db } from "../../database/client";
import { seriesSubtitles } from "../../database/schema/playback";
import type { PlaybackMedia } from "../../models/playback";

/**
 * The subtitle languages versions are served with: each track's, and English
 * for a sub whose subtitles are burned in.
 */
export const subtitleLanguagesOf = (media: readonly PlaybackMedia[]) => [
	...new Set(
		media.flatMap((version) => {
			const languages = version.subtitles.map((track) => track.language);

			if (version.hardsub) {
				return ["en", ...languages];
			}

			return languages;
		}),
	),
];

/**
 * Adds subtitle languages a stream of the series was served with to those
 * stored for it; see `seriesSubtitles`. Storing none still records that the
 * series was looked at, so it is not probed again.
 */
export const recordSubtitleLanguages = async (seriesId: string, languages: readonly string[]) => {
	await db
		.insert(seriesSubtitles)
		.values({
			checkedAt: new Date(),
			languages: [...languages],
			seriesId,
		})
		.onConflictDoUpdate({
			set: {
				checkedAt: sql`excluded.checked_at`,
				languages: sql`array(select distinct unnest(${seriesSubtitles.languages} || excluded.languages))`,
			},
			target: seriesSubtitles.seriesId,
		});
};
