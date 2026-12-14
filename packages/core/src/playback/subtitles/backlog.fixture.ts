import { getTableName, sql } from "drizzle-orm";

import { db } from "../../database/client";
import { animeSearch } from "../../database/schema/catalog";
import { episodeProgress, playbackPreference, seriesState } from "../../database/schema/library";
import { dubTranscription, episodeDub } from "../../database/schema/playback";
import { series, titleEpisode } from "../../database/schema/series";
import { backlog } from "./backlog";

/** A made-up series: its dubbed episodes, when each dub came out, and how popular it is. */
export interface DubbedSeries {
	id: string;
	anilistId: number;
	popularity: number;
	dubs: {
		episode: number;
		releasedAt?: Date;
	}[];
}

/**
 * Made-up dubbed series, stored in empty tables that shadow every table the
 * backlog reads, so it sees only them even on a populated development
 * database. The shadows are temporary tables, dropped with the test's
 * transaction.
 */
export class DubCatalogue {
	readonly #series: DubbedSeries[];

	constructor(dubbed: DubbedSeries[]) {
		this.#series = dubbed;
	}

	async store() {
		await Promise.all(
			[
				series,
				titleEpisode,
				episodeDub,
				animeSearch,
				episodeProgress,
				playbackPreference,
				seriesState,
				dubTranscription,
			].map((table) => {
				const name = sql.identifier(getTableName(table));

				return db.execute(sql`
					create temporary table ${name}
					(like public.${name} including all)
					on commit drop
				`);
			}),
		);

		await db.insert(series).values(
			this.#series.map((each) => ({
				anilistId: each.anilistId,
				id: each.id,
				key: `tv:${each.anilistId}`,
				kind: "tv" as const,
				laidOutAt: new Date(),
				title: each.id,
			})),
		);

		await db.insert(animeSearch).values(
			this.#series.map((each) => ({
				anilistId: each.anilistId,
				genres: [],
				isAdult: false,
				popularity: each.popularity,
				searchText: each.id,
				synonyms: [],
				trending: 0,
				updatedAt: new Date(),
			})),
		);

		const dubs = this.#series.flatMap((each) =>
			each.dubs.map((dub) => ({
				...dub,
				series: each,
			})),
		);

		await db.insert(titleEpisode).values(
			dubs.map((dub) => ({
				number: dub.episode,
				seriesId: dub.series.id,
			})),
		);

		await db.insert(episodeDub).values(
			dubs.map((dub) => ({
				anilistId: dub.series.anilistId,
				episode: dub.episode,
				releasedAt: dub.releasedAt ?? null,
			})),
		);
	}

	/**
	 * Reports a profile playing an episode at `watchedAt`, as the player does
	 * while it plays, and the audio the profile chose, if it chose one.
	 */
	static async play(play: {
		userId: string;
		audio?: "sub" | "dub";
		seriesId: string;
		episode: number;
		watchedAt?: Date;
	}) {
		await db.insert(episodeProgress).values({
			durationSeconds: 1440,
			episode: play.episode,
			finished: false,
			positionSeconds: 600,
			seriesId: play.seriesId,
			userId: play.userId,
			watchedAt: play.watchedAt ?? new Date(),
		});

		if (play.audio) {
			await db
				.insert(playbackPreference)
				.values({
					audio: play.audio,
					userId: play.userId,
				})
				.onConflictDoNothing();
		}
	}

	/**
	 * Listens to every due episode in turn, as the scheduler does, recording
	 * each as retimed, and returns them in the order the backlog gave them.
	 */
	async listenToAll(heard: string[] = []): Promise<string[]> {
		const next = await backlog.next();

		if (!next) {
			return heard;
		}

		await backlog.record(next, "retimed");

		return await this.listenToAll([...heard, `${next.seriesId} ${next.episode}`]);
	}
}
