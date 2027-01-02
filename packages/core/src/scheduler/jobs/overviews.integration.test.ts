import { beforeEach, expect, test } from "bun:test";

import { day } from "@sora/shared";
import { getTableName, sql } from "drizzle-orm";
import { Logger } from "graphile-worker";

import { db } from "../../database/client";
import { series, titleEpisode } from "../../database/schema/series";
import { correctBroken } from "./overviews";

beforeEach(async () => {
	// The job scans the entire catalogue. Keep it on the fixtures even when
	// the integration suite runs on a populated development database.
	await Promise.all(
		[series, titleEpisode].map((table) => {
			const name = sql.identifier(getTableName(table));

			return db.execute(sql`
				create temporary table ${name}
				(like public.${name} including all)
				on commit drop
			`);
		}),
	);
});

test("lays out only the series whose stored overview is broken", async () => {
	const now = Date.now();

	const overviews = new Map(
		Object.entries({
			abbreviation: "The space mission to the Moon is finally underway. While Dr.",
			code: "The second season of Wei&szlig; Survive.",
			episode: "The Straw Hats cross the desert.",
			initial: "With this he pilots his grandfather's robot, Mazinger Z.",
			name: "Wild Tiger is forced to team up with rookie Barnaby Brooks Jr.",
			opening: "Mr.",
			recent: "Ginga faces a far stronger rival. Mr.",
			whole: "An R&D team meets Dr. Xeno. He joins them.",
		}),
	);

	const ids = [...overviews.keys()];
	const anilistIdOf = (id: string) => -1000 - ids.indexOf(id);

	await db.insert(series).values(
		[...overviews].map(([id, overview]) => {
			let laidOutAt = new Date(now - 2 * day);

			if (id === "recent") {
				laidOutAt = new Date(now);
			}

			return {
				anilistId: anilistIdOf(id),
				id,
				key: `anilist:${anilistIdOf(id)}`,
				kind: "standalone" as const,
				laidOutAt,
				overview,
				title: id,
			};
		}),
	);

	await db.insert(titleEpisode).values({
		number: 1,
		overview: "The Straw Hats plus Vivi &amp; Ace continue through the desert.",
		seriesId: "episode",
	});

	const messages: string[] = [];

	const logger = new Logger(() => (_level, message) => {
		messages.push(message);
	});

	await correctBroken({}, { logger });

	const queued = await db.execute<{ key: string }>(sql`
		select key from graphile_worker.jobs
		where key in (${sql.join(
			ids.map((id) => sql`${`series:${anilistIdOf(id)}`}`),
			sql`, `,
		)})
	`);

	expect(new Set([...queued].map((job) => job.key))).toEqual(
		new Set(
			["abbreviation", "code", "episode", "opening"].map((id) => `series:${anilistIdOf(id)}`),
		),
	);
	expect(messages).toEqual(["Queued 4 series with a broken overview to be laid out again"]);
});
