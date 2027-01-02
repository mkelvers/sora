import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

import { attempt, day } from "@sora/shared";
import { Logger } from "graphile-worker";
import type { Job, JobHelpers } from "graphile-worker";

import * as client from "../../anilist/client";
import type { ResponseStore } from "../../anilist/client";
import { GenresDocument, TagsDocument } from "../../anilist/graphql.generated";
import { Query } from "../../anilist/query";
import { getGenres } from "../../catalog/queries/browse";
import * as search from "../../catalog/queries/search";
import { listTags } from "../../series/categories";
import { shownTitles } from "../../series/shown-title";
import * as airing from "./airing";
import { syncIndex, syncIndexTask } from "./search";

const genres = new Query(GenresDocument.toString()).key({});
const tags = new Query(TagsDocument.toString()).key({});

const isekai = {
	category: "Theme-Other",
	description: "Another world",
	isAdult: false,
	name: "Isekai",
};

/** AniList and the responses stored from it, with neither a network nor a database. */
class Upstream {
	readonly stored = new Map<string, Awaited<ReturnType<ResponseStore["find"]>>>();

	readonly fetch = mock((_url: string, init: RequestInit) => {
		if (String(init.body).includes("GenreCollection")) {
			return Promise.resolve(Response.json({ data: { GenreCollection: ["Action", "Drama"] } }));
		}

		return Promise.resolve(Response.json({ data: { MediaTagCollection: [isekai] } }));
	});

	readonly save = mock<ResponseStore["save"]>((key, response) => {
		this.stored.set(key, response);

		return Promise.resolve();
	});

	readonly anilist = client.connect({
		fetch: this.fetch,
		store: {
			find: (key) => Promise.resolve(this.stored.get(key)),
			save: this.save,
		},
	}).anilist;

	/** Stores a list of each kind that AniList no longer gives. */
	storeOld(ageMs: number) {
		const fetchedAt = new Date(Date.now() - ageMs);

		this.stored.set(genres, {
			data: { GenreCollection: ["Action"] },
			fetchedAt,
		});
		this.stored.set(tags, {
			data: { MediaTagCollection: [] },
			fetchedAt,
		});
	}
}

describe("the stored genres and tags", () => {
	let upstream = new Upstream();

	const log = mock();

	const runSync = async (full: boolean) => {
		const job: Job = {
			attempts: 1,
			created_at: new Date(0),
			flags: null,
			id: "42",
			is_available: false,
			job_queue_id: null,
			key: null,
			last_error: null,
			locked_at: new Date(0),
			locked_by: "worker-1",
			max_attempts: 25,
			payload: {},
			priority: -1,
			revision: 0,
			run_at: new Date(0),
			task_id: 1,
			task_identifier: syncIndexTask,
			updated_at: new Date(0),
		};

		const helpers: JobHelpers = {
			abortPromise: Promise.withResolvers<never>().promise,
			abortSignal: new AbortController().signal,
			addJob: () => Promise.resolve(job),
			addJobs: () => Promise.reject(new Error("The sync adds one job at a time")),
			getQueueName: () => null,
			job,
			logger: new Logger(() => log),
			query: () => Promise.reject(new Error("The sync must not query through its job")),
			withPgClient: () => Promise.reject(new Error("The sync must not take a client")),
		};

		await syncIndex({ full }, helpers);
	};

	beforeEach(() => {
		upstream = new Upstream();
		log.mockClear();
		spyOn(client, "anilist").mockImplementation(upstream.anilist);
		spyOn(search, "syncAnime").mockResolvedValue({
			pages: 1,
			stored: 50,
		});
		spyOn(shownTitles, "refresh").mockResolvedValue(0);
		spyOn(airing, "checkChangedStatuses").mockResolvedValue(0);
	});

	afterEach(() => {
		mock.restore();
	});

	test("serve genres as stored however old, without asking AniList", async () => {
		upstream.storeOld(365 * day);

		expect(await getGenres()).toEqual(["Action"]);
		expect(upstream.fetch).not.toHaveBeenCalled();
	});

	test("serve tags as stored however old, without asking AniList", async () => {
		upstream.storeOld(365 * day);

		// The unit tests have no database to count each tag's titles in, so only that fails.
		await attempt(listTags());

		expect(upstream.fetch).not.toHaveBeenCalled();
	});

	test("fetch and store genres when a new install has none", async () => {
		expect(await getGenres()).toEqual(["Action", "Drama"]);
		expect([...upstream.stored.keys()]).toEqual([genres]);
	});

	test("fetch and store tags when a new install has none", async () => {
		await attempt(listTags());

		expect([...upstream.stored.keys()]).toEqual([tags]);
	});

	test("are replaced by the weekly full sync, however fresh", async () => {
		upstream.storeOld(day);

		await runSync(true);

		expect(upstream.stored.get(genres)?.data).toEqual({ GenreCollection: ["Action", "Drama"] });
		expect(upstream.stored.get(tags)?.data).toEqual({ MediaTagCollection: [isekai] });
	});

	test("are left alone by the hourly sync", async () => {
		upstream.storeOld(365 * day);

		await runSync(false);

		expect(upstream.fetch).not.toHaveBeenCalled();
	});

	test("do not fail the sync when they cannot be fetched", async () => {
		upstream.fetch.mockRejectedValue(new Error("AniList is down"));

		await runSync(true);

		expect(upstream.save).not.toHaveBeenCalled();
		expect(log).toHaveBeenCalledWith(
			"error",
			expect.stringContaining("Could not refresh"),
			expect.anything(),
		);
	});

	test("do not fail the sync, or each other, when one cannot be stored", async () => {
		upstream.save.mockRejectedValueOnce(new Error("The database is down"));

		await runSync(true);

		expect([...upstream.stored.keys()]).toEqual([tags]);
	});
});
