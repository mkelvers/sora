import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { defined } from "@sora/shared";
import { and, eq, sql } from "drizzle-orm";
import sharp from "sharp";

import { db } from "../database/client";
import {
	imageEdge,
	noArtwork,
	series,
	titleArtwork,
	titleBackdropUpscale,
	titleImage,
} from "../database/schema/series";
import { pools } from "../scheduler/pools";
import { upscaleBackdropTask } from "../scheduler/queue";
import { upscaler } from "./realesrgan";
import { statusesOf, upscales } from "./upscale";
import { upscaledBackdropUrl } from "./upscaled-backdrop";

describe("backdrop upscale queue", () => {
	/** The series key the fixtures use; queries are scoped to it, so the development database's own upscales stay out. */
	const key = "tv:2147483646";
	const id = "upscale-test";

	const jobs = async () => {
		const rows = await db.execute<{
			attempts: number;
			attempts_left: number;
			id: string;
			last_error: string | null;
			locked_by: string | null;
			revision: number;
		}>(sql`
			select attempts, max_attempts - attempts as attempts_left, id::text, last_error, locked_by, revision from graphile_worker.jobs
			where task_identifier = ${upscaleBackdropTask}
				and key in (select 'upscale-backdrop:' || id from title_backdrop_upscale where key = ${key})
		`);

		return [...rows];
	};

	const claim = async (lockedAt: Date, attempts = sql`max_attempts`) => {
		const lockedBy = "pool-upscale-test";
		const timestamp = lockedAt.toISOString();
		await db.execute(sql`
			update graphile_worker._private_jobs
			set attempts = ${attempts}, locked_at = ${timestamp}::timestamptz, locked_by = ${lockedBy}
			where key in (select 'upscale-backdrop:' || id from title_backdrop_upscale where key = ${key})
		`);
		await db.execute(sql`
			update graphile_worker._private_job_queues
			set locked_at = ${timestamp}::timestamptz, locked_by = ${lockedBy}
			where queue_name = 'upscale-backdrop'
		`);
	};

	/** Records a failed final attempt the way graphile-worker does: attempts used up, the error kept, the lock released. */
	const exhaust = async (error: string) => {
		await db.execute(sql`
			update graphile_worker._private_jobs
			set attempts = max_attempts, last_error = ${error}, locked_at = null, locked_by = null
			where key in (select 'upscale-backdrop:' || id from title_backdrop_upscale where key = ${key})
		`);
	};

	let server: Bun.Server<undefined> | undefined;
	let sourceUrl: string;
	const request = () => upscales.request(id, sourceUrl);

	const status = async () => {
		const statuses = await statusesOf(key);

		return statuses.get(sourceUrl)?.status;
	};

	beforeAll(async () => {
		server = Bun.serve({
			fetch: () => new Response(null, { status: 404 }),
			hostname: "127.0.0.1",
			port: 0,
		});
		sourceUrl = new URL("/upscale-test.jpg", server.url).href;
		await db.insert(series).values({
			anilistId: -1,
			id,
			key,
			kind: "tv",
			laidOutAt: new Date(),
			title: "Upscale test",
		});
		await db.insert(titleArtwork).values({ key });
		await db.insert(titleImage).values({
			height: 1080,
			key,
			type: "backdrop",
			url: sourceUrl,
			voteAverage: 5,
			voteCount: 1,
			width: 1920,
		});
	}, 30_000);

	const stored = async () =>
		await db.select().from(titleBackdropUpscale).where(eq(titleBackdropUpscale.key, key));

	afterAll(async () => {
		await server?.stop(true);
	});

	test("rolls back the pending row when PostgreSQL rejects enqueue", async () => {
		await db.execute(sql`
			create function reject_upscale_enqueue() returns trigger language plpgsql as $$
			begin
				raise exception 'injected enqueue failure';
			end
			$$
		`);

		try {
			await db.execute(sql`
				create trigger reject_upscale_enqueue
				before insert or update on graphile_worker._private_jobs
				for each row execute function reject_upscale_enqueue()
			`);
			await expect(request()).rejects.toHaveProperty("cause.message", "injected enqueue failure");
			expect(await stored()).toHaveLength(0);
			expect(await jobs()).toEqual([]);

			await db.insert(titleBackdropUpscale).values({
				failure: "previous failure",
				key,
				sourceUrl,
				status: "failed",
			});
			await expect(request()).rejects.toHaveProperty("cause.message", "injected enqueue failure");
			const [failed] = await stored();
			expect(failed).toMatchObject({
				failure: "previous failure",
				status: "failed",
			});
			expect(await jobs()).toEqual([]);
		} finally {
			await db.execute(sql`drop function reject_upscale_enqueue() cascade`);
		}

		await request();
		expect(await status()).toBe("queued");
		expect(await jobs()).toHaveLength(1);
	});

	test("keeps one job across concurrent requests for a new upscale", async () => {
		await Promise.all([request(), request(), request(), request()]);
		expect(await stored()).toHaveLength(1);
		expect(await jobs()).toMatchObject([
			{
				attempts: 0,
				revision: 0,
			},
		]);
		expect(await status()).toBe("queued");
	});

	test("makes an orphan pending upscale retryable and requeues it once", async () => {
		const [orphan] = await db
			.insert(titleBackdropUpscale)
			.values({
				key,
				sourceUrl,
			})
			.returning();

		expect(await status()).toBe("failed");
		expect(await jobs()).toEqual([]);

		await Promise.all([request(), request(), request(), request()]);
		expect(await status()).toBe("queued");
		const statuses = await statusesOf(key);
		expect(statuses.get(sourceUrl)?.id).toBe(orphan?.id);
		expect(await jobs()).toMatchObject([
			{
				attempts: 0,
				revision: 0,
			},
		]);
	});

	test("keeps the running final attempt and recovers after a dead pool unlocks it", async () => {
		await request();
		await claim(new Date());
		const running = await jobs();
		expect(running).toHaveLength(1);
		expect(running[0]).toMatchObject({
			attempts_left: 0,
			locked_by: "pool-upscale-test",
		});
		await request();
		expect(await jobs()).toEqual(running);
		expect(await status()).toBe("upscaling");

		await claim(new Date(0));
		await pools.watch().stop();
		expect(await jobs()).toMatchObject([
			{
				attempts_left: 0,
				locked_by: null,
			},
		]);
		expect(await status()).toBe("failed");

		await Promise.all([request(), request()]);
		const recovered = await jobs();
		expect(recovered).toHaveLength(1);
		expect(recovered[0]).toMatchObject({
			attempts: 0,
			locked_by: null,
		});
		expect(await status()).toBe("queued");
	});

	test("keeps an upscale queued when the scheduler stops during its first attempt", async () => {
		await request();
		const [queued] = await jobs();
		await claim(new Date(0), sql`1`);
		expect(await status()).toBe("upscaling");

		await pools.watch().stop();
		expect(await status()).toBe("queued");

		await request();
		expect(await jobs()).toMatchObject([
			{
				attempts: 1,
				id: queued?.id,
				locked_by: null,
			},
		]);
	});

	test("queues a retry even while the failed job is still locked", async () => {
		await request();
		await claim(new Date());
		const [running] = await jobs();
		await db
			.update(titleBackdropUpscale)
			.set({
				failure: "previous failure",
				status: "failed",
			})
			.where(eq(titleBackdropUpscale.key, key));

		await Promise.all([request(), request()]);
		const retried = await jobs();
		expect(retried).toHaveLength(1);
		expect(retried[0]).toMatchObject({
			attempts: 0,
			locked_by: null,
		});
		expect(retried[0]?.id).not.toBe(running?.id);
		const [pending] = await stored();
		expect(pending).toMatchObject({
			failure: null,
			status: "pending",
		});
	});

	test("shows the worker's failure and lets the viewer retry after job completion", async () => {
		await request();
		const [queued] = await stored();
		await upscales.run(queued?.id ?? "");
		const [failed] = await stored();
		expect(failed).toMatchObject({
			failure: "TMDB answered 404",
			status: "failed",
		});

		await request();
		expect(await jobs()).toHaveLength(1);
		expect(await status()).toBe("queued");
	});

	test("makes an exhausted job retryable when the worker cannot save its result", async () => {
		await request();
		await db.execute(sql`
			create function reject_upscale_result() returns trigger language plpgsql as $$
			begin
				raise exception 'injected result write failure';
			end
			$$
		`);

		try {
			await db.execute(sql`
				create trigger reject_upscale_result
				before update on title_backdrop_upscale
				for each row execute function reject_upscale_result()
			`);
			const [queued] = await stored();
			// The failing write gets its own savepoint, so it cannot abort the test's transaction.
			await expect(
				db.transaction(async () => await upscales.run(queued?.id ?? "")),
			).rejects.toThrow('update "title_backdrop_upscale"');
		} finally {
			await db.execute(sql`drop function reject_upscale_result() cascade`);
		}

		const [kept] = await stored();
		expect(kept?.status).toBe("pending");
		await exhaust("injected result write failure");
		expect(await jobs()).toMatchObject([
			{
				attempts_left: 0,
				last_error: expect.stringContaining("injected result write failure"),
				locked_by: null,
			},
		]);
		expect(await status()).toBe("failed");

		await request();
		expect(await jobs()).toMatchObject([
			{
				attempts: 0,
				locked_by: null,
			},
		]);
		expect(await status()).toBe("queued");
	});

	test("leaves a completed upscale alone", async () => {
		await db.insert(titleBackdropUpscale).values({
			height: 2160,
			key,
			sourceUrl,
			status: "done",
		});
		await request();
		expect(await status()).toBe("done");
		expect(await jobs()).toEqual([]);
	});
});

describe("the backdrop shown once an upscale is ready", () => {
	const key = "tv:2147483645";
	const id = "upscale-shown-test";
	const siblingId = "upscale-shown-sibling-test";

	let server: Bun.Server<undefined> | undefined;
	let standIn: ReturnType<typeof spyOn<typeof upscaler, "upscale">> | undefined;
	let source: string;
	let sourceAt1280: string;
	let other: string;
	let picture: Buffer;

	const showByDefault = async (sharing: string, backdropUrl: string) => {
		await db
			.update(series)
			.set({ backdropUrl })
			.where(and(eq(series.key, key), eq(series.id, sharing)));
	};

	const pick = async (backdropUrlOverride: string | null) => {
		await db.update(titleArtwork).set({ backdropUrlOverride }).where(eq(titleArtwork.key, key));
	};

	const picked = async () => {
		const [row] = await db
			.select({ url: titleArtwork.backdropUrlOverride })
			.from(titleArtwork)
			.where(eq(titleArtwork.key, key));

		return defined(row).url;
	};

	const upscale = async () => {
		const [row] = await db
			.select({
				id: titleBackdropUpscale.id,
				status: titleBackdropUpscale.status,
			})
			.from(titleBackdropUpscale)
			.where(eq(titleBackdropUpscale.key, key));

		return defined(row);
	};

	/** Finishes the requested upscale as the scheduler's job does, and returns where it is served. */
	const finish = async () => {
		const { id: queuedId } = await upscale();
		await upscales.run(queuedId);
		const { id: doneId, status } = await upscale();
		expect(status).toBe("done");

		return upscaledBackdropUrl(doneId);
	};

	/** Stores a finished upscale of `source` that an older version of the upscaling made. */
	const storeOutdated = async () => {
		const [row] = await db
			.insert(titleBackdropUpscale)
			.values({
				height: 90,
				image: picture,
				key,
				sourceUrl: source,
				status: "done",
				width: 160,
			})
			.returning({ id: titleBackdropUpscale.id });

		return upscaledBackdropUrl(defined(row).id);
	};

	beforeAll(async () => {
		picture = await sharp({
			create: {
				background: "#336699",
				channels: 3,
				height: 90,
				width: 160,
			},
		})
			.jpeg()
			.toBuffer();

		server = Bun.serve({
			fetch: () => new Response(new Uint8Array(picture)),
			hostname: "127.0.0.1",
			port: 0,
		});
		standIn = spyOn(upscaler, "upscale").mockImplementation((original) =>
			Promise.resolve(original),
		);

		source = new URL("/t/p/original/shown.jpg", server.url).href;
		sourceAt1280 = new URL("/t/p/w1280/shown.jpg", server.url).href;
		other = new URL("/t/p/original/other.jpg", server.url).href;

		await db.insert(series).values(
			[id, siblingId].map((sharing, index) => ({
				anilistId: -2 - index,
				backdropUrl: other,
				id: sharing,
				key,
				kind: "tv" as const,
				laidOutAt: new Date(),
				title: "Upscale shown test",
			})),
		);
		await db.insert(titleArtwork).values({ key });
		await db.insert(titleImage).values(
			[source, other].map((url) => ({
				height: 90,
				isCollage: false,
				key,
				type: "backdrop" as const,
				url,
				voteAverage: 5,
				voteCount: 1,
				width: 160,
			})),
		);
	}, 30_000);

	afterAll(async () => {
		standIn?.mockRestore();
		await server?.stop(true);
	});

	test("replaces the default backdrop and measures the new one's edges", async () => {
		await showByDefault(id, source);
		await showByDefault(siblingId, source);
		await upscales.request(id, source);
		const url = await finish();
		expect(await picked()).toBe(url);
		expect(await db.$count(imageEdge, eq(imageEdge.url, url))).toBe(1);
	});

	test("replaces a default backdrop stored in another size", async () => {
		await showByDefault(id, sourceAt1280);
		await upscales.request(id, source);
		const url = await finish();
		expect(await picked()).toBe(url);
	});

	test.each([id, siblingId])(
		"replaces the default backdrop only %s shows of the series sharing the title",
		async (shownBy) => {
			await showByDefault(shownBy, source);
			await upscales.request(shownBy, source);
			const url = await finish();
			expect(await picked()).toBe(url);
		},
	);

	test("replaces a backdrop picked by hand and measures the new one's edges", async () => {
		await pick(source);
		await upscales.request(id, source);
		const url = await finish();
		expect(await picked()).toBe(url);
		expect(await db.$count(imageEdge, eq(imageEdge.url, url))).toBe(1);
	});

	test("keeps another picture picked while the upscale was being made", async () => {
		await showByDefault(id, source);
		await upscales.request(id, source);
		await pick(other);
		await finish();
		expect(await picked()).toBe(other);
	});

	test("keeps no backdrop when that was picked while the upscale was being made", async () => {
		await showByDefault(id, source);
		await upscales.request(id, source);
		await pick(noArtwork);
		await finish();
		expect(await picked()).toBe(noArtwork);
	});

	test("keeps the default backdrop when it is not the upscaled one", async () => {
		await pick(source);
		await upscales.request(id, source);
		await pick(null);
		await finish();
		expect(await picked()).toBeNull();
	});

	test("replaces the default backdrop when its upscale already exists", async () => {
		await showByDefault(id, sourceAt1280);
		const url = await storeOutdated();
		await upscales.request(id, source);
		expect(await picked()).toBe(url);
		expect(await db.$count(imageEdge, eq(imageEdge.url, url))).toBe(1);
	});

	test("replaces a backdrop picked by hand when its upscale already exists", async () => {
		await pick(source);
		const url = await storeOutdated();
		await upscales.request(id, source);
		expect(await picked()).toBe(url);
	});

	test("keeps another choice when the upscale already exists", async () => {
		await showByDefault(id, source);
		await storeOutdated();
		await pick(other);
		await upscales.request(id, source);
		expect(await picked()).toBe(other);
		await pick(noArtwork);
		await upscales.request(id, source);
		expect(await picked()).toBe(noArtwork);
	});

	test("leaves a default backdrop alone when an older upscale of it is remade", async () => {
		await showByDefault(id, source);
		const before = await storeOutdated();
		const url = await finish();
		expect(url).not.toBe(before);
		expect(await picked()).toBeNull();
	});

	test("keeps the original picked over its upscale when that is remade", async () => {
		await storeOutdated();
		await pick(source);
		await finish();
		expect(await picked()).toBe(source);
	});

	test("replaces an older upscale in use when it is remade", async () => {
		const before = await storeOutdated();
		await pick(before);
		const url = await finish();
		expect(url).not.toBe(before);
		expect(await picked()).toBe(url);
		expect(await db.$count(imageEdge, eq(imageEdge.url, url))).toBe(1);
	});
});
