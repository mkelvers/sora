import { beforeEach, describe, expect, test } from "bun:test";

import { sequence } from "@sora/shared";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";

import { db, sqlConnection } from "../../database/client";
import { animeSearch, animeSearchTag } from "../../database/schema/catalog";
import { storeTags } from "./sql/tags.generated";

const base = -Math.floor(Math.random() * 1_000_000_000) - 1000;
const [first, second, other] = [base, base - 1, base - 2];

type StoredTag = typeof animeSearchTag.$inferInsert;

/** The fixture entries' tags, stored as a sync stores them. */
const fixture = {
	/** Where each stored tag of `first` lies, which a rewrite changes. */
	async places() {
		return await db
			.select({
				place: sql<string>`${animeSearchTag}.ctid::text`,
				tag: animeSearchTag.tag,
			})
			.from(animeSearchTag)
			.where(eq(animeSearchTag.anilistId, first))
			.orderBy(asc(animeSearchTag.tag));
	},

	/** How many statements that write tags the connection keeps. */
	async statements() {
		return await db.$count(
			sql`pg_prepared_statements where statement like '%anime_search_tag%' and statement not like '%pg_prepared_statements%'`,
		);
	},

	/** Makes `tags` the stored tags of the entries in `anilistIds`. */
	async store(anilistIds: number[], tags: StoredTag[]) {
		await storeTags.run(
			{
				anilistIds: JSON.stringify(anilistIds),
				tags: JSON.stringify(tags),
			},
			sqlConnection,
		);
	},

	/** Every stored tag of the fixture entries, in a fixed order. */
	async stored() {
		return await db
			.select()
			.from(animeSearchTag)
			.where(inArray(animeSearchTag.anilistId, [first, second, other]))
			.orderBy(desc(animeSearchTag.anilistId), asc(animeSearchTag.tag));
	},

	/** A tag of an entry, as the sync reads it from AniList. */
	tag(anilistId: number, name: string, fields: Partial<StoredTag> = {}): StoredTag {
		return {
			adult: false,
			anilistId,
			rank: 50,
			spoiler: false,
			tag: name,
			...fields,
		};
	},
};

describe("storeTags", () => {
	beforeEach(async () => {
		await db.insert(animeSearch).values(
			[first, second, other].map((anilistId): typeof animeSearch.$inferInsert => ({
				anilistId,
				genres: [],
				isAdult: false,
				popularity: 1,
				searchText: "store tags fixture",
				studios: [],
				synonyms: [],
				trending: 0,
				updatedAt: new Date(),
			})),
		);
	});

	test("stores every field of a tag, whatever characters its name has", async () => {
		const listed = [
			fixture.tag(first, `"Quoted", it's \\ 100% 'ok' {x} 日本`, {
				adult: true,
				rank: 100,
				spoiler: true,
			}),
			fixture.tag(second, "Isekai", {
				rank: 0,
			}),
		];

		await fixture.store([first, second], listed);

		expect(await fixture.stored()).toEqual(listed);
	});

	test("changes, adds and removes tags of the given entries, and leaves other entries alone", async () => {
		await fixture.store(
			[first, second, other],
			[
				fixture.tag(first, "Changed"),
				fixture.tag(first, "Gone"),
				fixture.tag(second, "Gone"),
				fixture.tag(other, "Gone"),
			],
		);

		const changed = fixture.tag(first, "Changed", {
			rank: 90,
			spoiler: true,
		});

		await fixture.store([first, second], [fixture.tag(first, "Added"), changed]);

		expect(await fixture.stored()).toEqual([
			fixture.tag(first, "Added"),
			changed,
			fixture.tag(other, "Gone"),
		]);
	});

	test("removes every tag of entries AniList lists none for", async () => {
		await fixture.store([first, other], [fixture.tag(first, "Gone"), fixture.tag(other, "Kept")]);
		await fixture.store([first], []);

		expect(await fixture.stored()).toEqual([fixture.tag(other, "Kept")]);
	});

	test("does not rewrite a tag that did not change", async () => {
		await fixture.store([first], [fixture.tag(first, "Changed"), fixture.tag(first, "Same")]);
		const [changedBefore, sameBefore] = await fixture.places();

		await fixture.store(
			[first],
			[
				fixture.tag(first, "Changed", {
					rank: 60,
				}),
				fixture.tag(first, "Same"),
			],
		);

		const [changedAfter, sameAfter] = await fixture.places();

		expect(sameAfter).toEqual(sameBefore);
		expect(changedAfter).not.toEqual(changedBefore);
	});

	test("stores nothing when one tag cannot be stored", async () => {
		await fixture.store([first], [fixture.tag(first, "Kept")]);

		// The savepoint keeps the failure from ending the test's own transaction.
		await expect(
			db.transaction(
				async () =>
					await fixture.store(
						[first],
						[
							fixture.tag(first, "Added"),
							fixture.tag(first, "Broken", {
								rank: 2 ** 40,
							}),
						],
					),
			),
		).rejects.toThrow();

		expect(await fixture.stored()).toEqual([fixture.tag(first, "Kept")]);
	});

	test("keeps no further statement on the connection for another number of tags", async () => {
		await fixture.store([first], [fixture.tag(first, "Tag 0")]);
		const before = await fixture.statements();

		await sequence.all([2, 3, 4, 5], async (count) => {
			await fixture.store(
				[first],
				Array.from({ length: count }, (_, index) => fixture.tag(first, `Tag ${index}`)),
			);
		});

		expect(before).toBeGreaterThan(0);
		expect(await fixture.statements()).toBe(before);
	});
});
