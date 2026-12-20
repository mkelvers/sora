import { afterAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

import { hour } from "@sora/shared";
import { and, eq, sql } from "drizzle-orm";
import { Logger } from "graphile-worker";

import { db } from "../../database/client";
import { dubTranscription, subtitleRefinement } from "../../database/schema/playback";
import { DubCatalogue } from "../../playback/subtitles/backlog.fixture";
import { YieldedError } from "../../playback/subtitles/download";
import * as listen from "../../playback/subtitles/listen";
import type { Refinement } from "../../playback/subtitles/refine";
import { refineSubtitlesTask } from "../queue";
import { feedRefinements, refineCues } from "./subtitles";

const logger = new Logger(() => mock());

// Listening streams the dub and runs whisper.cpp on a GPU, neither of which
// runs here; the job's part is what it stores of the result.
const original = {
	...listen,
};

const hearDub = mock<typeof listen.hearDub>();

mock.module("../../playback/subtitles/listen", () => ({
	...original,
	hearDub,
}));

afterAll(() => {
	mock.module("../../playback/subtitles/listen", () => original);
});

/** A dub episode of the fixture catalogue, and what the jobs stored and queued for it. */
class DubEpisode {
	readonly seriesId = "dubbed";
	readonly episode: number;
	readonly #key: string;
	readonly #graphileKey: string;

	constructor(episode: number) {
		this.episode = episode;
		this.#key = `dubbed:${episode}`;
		this.#graphileKey = `refine-subtitles:${this.seriesId}:${episode}`;
	}

	/** What `hearDub` returns once it heard the episode. */
	heard(refinement: Refinement | null) {
		return {
			downloaded: 30_000_000,
			key: this.#key,
			missingSeconds: 0,
			refinement,
		};
	}

	/** The payloads of the refine jobs queued for it. */
	async queued() {
		const rows = await db.execute<{
			payload: unknown;
		}>(sql`
			select job.payload
			from graphile_worker._private_jobs job
			join graphile_worker._private_tasks task on task.id = job.task_id
			where task.identifier = ${refineSubtitlesTask}
				and job.key = ${this.#graphileKey}
		`);

		return rows.map(({ payload }) => payload);
	}

	/** Makes its queued job one that failed every attempt. */
	async giveUp() {
		await db.execute(sql`
			update graphile_worker._private_jobs
			set attempts = max_attempts, last_error = 'The scheduler stopped'
			where key = ${this.#graphileKey}
		`);
	}

	/** How listening to it went, as the backlog stored it. */
	async outcome() {
		const [row] = await db
			.select({
				outcome: dubTranscription.outcome,
			})
			.from(dubTranscription)
			.where(
				and(
					eq(dubTranscription.seriesId, this.seriesId),
					eq(dubTranscription.episode, this.episode),
				),
			);

		return row?.outcome ?? null;
	}

	/** The line timings stored for it; `null` inside for a dub that did not match. */
	async refinement() {
		const [row] = await db
			.select({
				anchors: subtitleRefinement.anchors,
			})
			.from(subtitleRefinement)
			.where(eq(subtitleRefinement.key, this.#key));

		return row ?? null;
	}
}

const first = new DubEpisode(1);

/** Someone streaming an episode of a series nobody listens to, so only the stream counts. */
const stream = {
	audio: "sub",
	episode: 1,
	seriesId: "streamed",
	userId: "sub-viewer",
} as const;

beforeEach(async () => {
	await new DubCatalogue([
		{
			anilistId: -9201,
			dubs: [
				{
					episode: 1,
				},
				{
					episode: 2,
				},
			],
			id: "dubbed",
			popularity: 1,
		},
	]).store();
	await db.execute(sql`
		create temporary table subtitle_refinement
		(like public.subtitle_refinement including all)
		on commit drop
	`);
	// The feeder looks at every refine job; leave only those of the fixtures.
	await db.execute(sql`
		delete from graphile_worker._private_jobs
		where task_id in (
			select id from graphile_worker._private_tasks
			where identifier = ${refineSubtitlesTask}
		)
	`);
});

describe("feedRefinements", () => {
	test("queues the next due episode", async () => {
		await feedRefinements();

		expect(await first.queued()).toEqual([
			{
				episode: 1,
				played: false,
				seriesId: "dubbed",
			},
		]);
	});

	test("moves on from an episode whose job failed every attempt, recording it as failed", async () => {
		await feedRefinements();
		await first.giveUp();
		await feedRefinements();

		expect(await first.queued()).toEqual([]);
		expect(await first.outcome()).toBe("failed");
		expect(await new DubEpisode(2).queued()).toHaveLength(1);
	});

	test("records the episodes of dead jobs as failed even when another dead job names no episode", async () => {
		await feedRefinements();
		await first.giveUp();
		await db.execute(sql`
			select graphile_worker.add_job(
				identifier => ${refineSubtitlesTask},
				payload => '{"broken": true}'::json,
				queue_name => 'refine-subtitles',
				job_key => 'refine-subtitles:broken',
				max_attempts => 3
			)
		`);
		await db.execute(sql`
			update graphile_worker._private_jobs
			set attempts = max_attempts
			where key = 'refine-subtitles:broken'
		`);
		await feedRefinements();

		expect(await first.outcome()).toBe("failed");
		expect(await new DubEpisode(2).queued()).toHaveLength(1);
	});

	test("queues nothing more while one is queued", async () => {
		await feedRefinements();
		await feedRefinements();

		expect(await first.queued()).toHaveLength(1);
		expect(await new DubEpisode(2).queued()).toEqual([]);
	});

	test("queues nothing from the backlog while someone streams", async () => {
		await DubCatalogue.play(stream);
		await feedRefinements();

		expect(await first.queued()).toEqual([]);
	});
});

describe("refineCues", () => {
	const unplayed = {
		episode: 1,
		played: false,
		seriesId: "dubbed",
	};

	beforeEach(() => {
		hearDub.mockReset();
	});

	test("stores the lines timed to the dub, and records the episode as retimed", async () => {
		const anchors = [
			{
				end: 12.4,
				movedEnd: 13.1,
				movedStart: 10.9,
				start: 10.2,
			},
		];

		hearDub.mockResolvedValueOnce(
			first.heard({
				anchors,
				shifts: [],
			}),
		);

		await refineCues(unplayed, {
			abortSignal: new AbortController().signal,
			logger,
		});

		expect(await first.refinement()).toEqual({
			anchors,
		});
		expect(await first.outcome()).toBe("retimed");
	});

	test("moves past a dub with its own dialogue without saving a timing override", async () => {
		hearDub.mockResolvedValueOnce(null);
		await refineCues(unplayed, {
			abortSignal: new AbortController().signal,
			logger,
		});
		expect(await first.refinement()).toBeNull();
		expect(await first.outcome()).toBe("unmatched");
		await feedRefinements();
		expect(await new DubEpisode(2).queued()).toHaveLength(1);
	});

	test("records a dub that does not speak the sub's script as unmatched", async () => {
		hearDub.mockResolvedValueOnce(first.heard(null));

		await refineCues(unplayed, {
			abortSignal: new AbortController().signal,
			logger,
		});

		expect(await first.refinement()).toEqual({
			anchors: null,
		});
		expect(await first.outcome()).toBe("unmatched");
	});

	test("records an episode it could not listen to, to try again later", async () => {
		hearDub.mockRejectedValueOnce(
			new listen.SubtitleRefinementError("The sub and the dub cannot both be streamed"),
		);

		await refineCues(unplayed, {
			abortSignal: new AbortController().signal,
			logger,
		});

		expect(await first.outcome()).toBe("failed");
	});

	test("records nothing when it stopped for a stream, so the backlog gives the episode again", async () => {
		hearDub.mockRejectedValueOnce(new YieldedError("Someone started streaming"));

		await refineCues(unplayed, {
			abortSignal: new AbortController().signal,
			logger,
		});

		expect(await first.outcome()).toBeNull();
	});

	test("records nothing when the scheduler stops during it, so it is not held back as a failure", async () => {
		const stopping = new AbortController();

		hearDub.mockImplementationOnce(() => {
			stopping.abort(new Error("The scheduler stops"));

			return Promise.reject(new Error("The scheduler stops"));
		});

		await refineCues(unplayed, {
			abortSignal: stopping.signal,
			logger,
		});

		expect(await first.outcome()).toBeNull();
	});

	test("gives up on an episode before graphile-worker hands its job to a second worker", async () => {
		const limit = new AbortController();
		using timeout = spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);

		hearDub.mockImplementationOnce((_request, { signal }) => {
			const { promise, reject } = Promise.withResolvers<never>();

			signal?.addEventListener("abort", () => reject(signal.reason));
			limit.abort(new Error("It took too long"));

			return promise;
		});

		await refineCues(unplayed, {
			abortSignal: new AbortController().signal,
			logger,
		});

		/** How long graphile-worker leaves a job locked before it takes its worker for dead. */
		const abandonedAfterMs = 4 * hour;

		expect(timeout.mock.calls[0]?.[0]).toBeLessThan(abandonedAfterMs);
		expect(await first.outcome()).toBeNull();
	});

	test("leaves an episode nobody played for later while someone streams", async () => {
		await DubCatalogue.play(stream);
		await refineCues(unplayed, {
			abortSignal: new AbortController().signal,
			logger,
		});

		expect(hearDub).not.toHaveBeenCalled();
		expect(await first.outcome()).toBeNull();
	});

	test("listens to an episode someone played while someone streams", async () => {
		hearDub.mockResolvedValueOnce(first.heard(null));

		await DubCatalogue.play(stream);
		await refineCues(
			{
				...unplayed,
				played: true,
			},
			{
				abortSignal: new AbortController().signal,
				logger,
			},
		);

		expect(await first.outcome()).toBe("unmatched");
	});
});
