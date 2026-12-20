import { sql } from "drizzle-orm";

import { db } from "../../database/client";
import { seriesSubtitles } from "../../database/schema/playback";
import type { PlaybackMedia } from "../../models/playback";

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
