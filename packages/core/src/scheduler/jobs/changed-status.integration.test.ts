import { expect, test } from "bun:test";

import { day } from "@sora/shared";
import { eq, sql } from "drizzle-orm";

import { db } from "../../database/client";
import { anime, animeSearch } from "../../database/schema/catalog";
import { airingCheckPriority, scheduleAiringCheck } from "../queue";
import { checkChangedStatuses } from "./airing";
import { Airing } from "./airing.fixture";

/** A series stored as airing, last read from AniList yesterday, whose next check is a week away. */
class Waiting extends Airing {
	override async add(carried: readonly number[]) {
		await super.add(carried);
		await db
			.update(anime)
			.set({ refreshedAt: new Date(Date.now() - day) })
			.where(eq(anime.anilistId, this.anilistId));
		await scheduleAiringCheck(
			{
				anilistId: this.anilistId,
				attempt: 0,
				awaitedEpisode: null,
			},
			new Date(Date.now() + 7 * day),
		);
	}

	/** Stores the status the search index has, and when AniList last changed the entry. */
	async index(status: "FINISHED" | "RELEASING", updatedAt: Date) {
		await db.insert(animeSearch).values({
			anilistId: this.anilistId,
			genres: [],
			isAdult: false,
			popularity: 1,
			searchText: "waiting",
			status,
			synonyms: [],
			trending: 0,
			updatedAt,
		});
	}

	async isDue() {
		const [job] = await db.execute<{
			due: boolean;
			priority: number;
		}>(sql`
			select run_at <= now() as due, priority
			from graphile_worker.jobs
			where key = ${`airing:${this.anilistId}`}
		`);

		expect(job?.priority).toBe(airingCheckPriority);

		return job?.due;
	}
}

test("a status AniList changed since the last check brings the next one forward", async () => {
	const waiting = new Waiting();
	await waiting.add([1]);
	await waiting.index("FINISHED", new Date());

	await checkChangedStatuses();

	expect(await waiting.isDue()).toBe(true);
});

test("a check is left alone when the status is the same or was already checked", async () => {
	const same = new Waiting();
	await same.add([1]);
	await same.index("RELEASING", new Date());

	const known = new Waiting();
	await known.add([1]);
	await known.index("FINISHED", new Date(Date.now() - 2 * day));

	await checkChangedStatuses();

	expect(await same.isDue()).toBe(false);
	expect(await known.isDue()).toBe(false);
});
