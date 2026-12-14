import { setTimeout as sleep } from "node:timers/promises";

import { attempt, hour, minute } from "@sora/shared";
import type { Runner, Task } from "graphile-worker";

import { aniListPriority } from "../anilist/client";
import { config } from "../config";
import { whisper } from "../playback/subtitles/whisper";
import { hasRenderNode } from "../render-nodes";
import { upscaler } from "../series/realesrgan";
import { upscales } from "../series/upscale";
import { fillEmptyCatalog } from "./first-start";
import { JobPriority } from "./job-priority";
import { reviveChecks, reviveChecksTask, track } from "./jobs/airing";
import { checkHealth, healthTask, pruneLog, pruneLogTask } from "./jobs/calls";
import { syncProviders, syncProvidersTask } from "./jobs/catalogs";
import { pruneDead, pruneDeadTask } from "./jobs/dead-jobs";
import { refreshStale, refreshStaleTask, storeFacts, storeFactsTask } from "./jobs/details";
import { syncSchedule, syncScheduleTask } from "./jobs/dubs";
import { storeMissing, storeMissingTask } from "./jobs/edges";
import { lookUp } from "./jobs/episodes";
import { storeImages, storeImagesTask } from "./jobs/featured-images";
import { syncTmdb, syncTmdbTask } from "./jobs/hints";
import { rematchOutdated, rematchOutdatedTask } from "./jobs/mappings";
import { pollAniKoto, watchAnikoto, watchAnikotoTask } from "./jobs/releases";
import { backfillSeries, backfillSeriesTask, syncIndex, syncIndexTask } from "./jobs/search";
import {
	discoverEntries,
	discoverEntriesTask,
	refreshEpisodeDetails,
	refreshDetailsTask,
	refreshEpisodeListings,
	refreshListingsTask,
	storeEntry,
} from "./jobs/series";
import { detectSegments } from "./jobs/skips";
import { chooseFrames, chooseFramesTask } from "./jobs/stills";
import { feedRefinements, probeLanguages, refineCues } from "./jobs/subtitles";
import { syncWeeks, syncWeeksTask } from "./jobs/timetables";
import { storeActivity, storeActivityTask } from "./jobs/trends";
import { enlargeBackdrop } from "./jobs/upscale";
import { failInvalid } from "./payload";
import { pools } from "./pools";
import {
	detectSegmentsTask,
	feedRefinementsTask,
	lookupNowTask,
	lookupEpisodesTask,
	pollAnikotoTask,
	probeSubtitlesTask,
	refineSubtitlesTask,
	seriesStorePriority,
	storeNowTask,
	storeSeriesTask,
	trackAiringTask,
	upscaleBackdropTask,
} from "./queue";

/** The running scheduler. */
export interface Scheduler {
	/**
	 * Settles once every worker has stopped. Rejects when a pool stops taking
	 * jobs, which only a restart mends; see {@link pools.watch}.
	 */
	promise: Promise<void>;
	stop: () => Promise<void>;
}

/** Tasks for work a viewer is waiting on; see {@link storeNowTask}. */
const waitedOnTasks = {
	[storeNowTask]: storeEntry,
	[lookupNowTask]: lookUp,
} satisfies Record<string, Task>;

export const scheduler = {
	/**
	 * Starts the background scheduler, which follows every airing anime, stores
	 * each new episode once a provider carries it, watches AniKoto for new
	 * episodes as they air, for dubs as AnimeSchedule expects them, and for the
	 * rest every half hour, looks stored titles up on providers,
	 * keeps stored series current as seasons air and new ones are announced,
	 * mirrors the provider catalogues titles are matched against, keeps the
	 * search index current while storing the most popular titles, and this
	 * season's and the next's, ahead of any search or browse, keeps the hints that match titles to TMDB current, and warns
	 * about providers that stop working, and drops jobs that failed every attempt.
	 *
	 * On a fresh database it first queues what fills the catalogue; see
	 * {@link fillEmptyCatalog}.
	 *
	 * Several schedulers may run at once; graphile-worker hands each job to one
	 * of them. Stop it with `stop()`; by default it also stops on SIGINT and
	 * SIGTERM.
	 */
	async start(): Promise<Scheduler> {
		// Pools that stop without shutting down keep their jobs locked, and a pool
		// can stop taking jobs; see pools.watch.
		const watched = pools.watch();

		const main = await watched.run("main", {
			// Long jobs, such as a full catalogue sync or an airing check waiting
			// out a provider's rate limit, must not take every slot from a layout a
			// viewer is waiting on. AniList's limit is shared by the whole process
			// and serves the most urgent job first, so more slots cost it nothing.
			concurrency: 8,
			connectionString: config.databaseUrl,
			crontab: [
				`0 * * * * ${reviveChecksTask}`,
				`30 4 * * * ${discoverEntriesTask}`,
				// As far apart as `runEveryMs` says.
				`*/12 * * * * ${refreshDetailsTask}`,
				// Half past, so a run never lands on the hour when most episodes air.
				`30 * * * * ${refreshListingsTask}`,
				// Catalogue upkeep runs ahead of queued layouts, which can number in the
				// hundreds; the first run after a start catches up on what changed.
				`15 * * * * ${syncProvidersTask} ?id=provider-catalogs-changes&fill=1h&priority=-1`,
				`45 3 * * 0 ${syncProvidersTask} ?id=provider-catalogs-full&fill=1w&priority=-1 {full:true}`,
				`50 4 * * * ${pruneLogTask} ?priority=-1`,
				`55 4 * * * ${pruneDeadTask} ?priority=-1`,
				`25 * * * * ${healthTask}`,
				`5 * * * * ${syncIndexTask} ?id=search-index-changes&fill=1h&priority=-1`,
				`20 2 * * 1 ${syncIndexTask} ?id=search-index-full&fill=1w&priority=-1 {full:true}`,
				`10,40 * * * * ${backfillSeriesTask} ?priority=-1`,
				`35 5 * * * ${syncTmdbTask} ?id=tmdb-hints&fill=1d&priority=-1`,
				`55 * * * * ${storeMissingTask} ?fill=1h&priority=-1`,
				`40 * * * * ${storeImagesTask} ?priority=-1`,
				`*/5 * * * * ${chooseFramesTask} ?priority=-1`,
				`20 * * * * ${syncWeeksTask} ?id=timetables&fill=1h&priority=-1`,
				// Before the featured titles change at 06:00 UTC.
				`30 5 * * * ${storeActivityTask} ?id=anime-trends&fill=1d&priority=-1`,
				// Five AniList requests a run until every stored anime has been fetched
				// with the fields added last, then none.
				`*/10 * * * * ${refreshStaleTask} ?priority=5`,
				`50 * * * * ${storeFactsTask} ?priority=5`,
				`*/10 * * * * ${rematchOutdatedTask} ?priority=5`,
			].join("\n"),
			taskList: failInvalid(
				JobPriority.applyTo({
					[trackAiringTask]: track,
					[reviveChecksTask]: reviveChecks,
					[storeSeriesTask]: storeEntry,
					...waitedOnTasks,
					[discoverEntriesTask]: discoverEntries,
					[refreshDetailsTask]: refreshEpisodeDetails,
					[refreshListingsTask]: refreshEpisodeListings,
					[syncProvidersTask]: syncProviders,
					[pruneLogTask]: pruneLog,
					[pruneDeadTask]: pruneDead,
					[healthTask]: checkHealth,
					[syncIndexTask]: syncIndex,
					[backfillSeriesTask]: backfillSeries,
					[syncTmdbTask]: syncTmdb,
					[storeMissingTask]: storeMissing,
					[storeImagesTask]: storeImages,
					[chooseFramesTask]: chooseFrames,
					[syncWeeksTask]: syncWeeks,
					[storeActivityTask]: storeActivity,
					[refreshStaleTask]: refreshStale,
					[storeFactsTask]: storeFacts,
					[rematchOutdatedTask]: rematchOutdated,
				}),
			),
		});

		await fillEmptyCatalog(main);

		// Every slot above can be held for minutes by jobs waiting their turn on
		// AniList, and a running job is never interrupted, so work a viewer waits
		// on has workers of its own. It still runs ahead of those jobs on AniList.
		// A slot for each title of a search page lets their layouts run at once
		// and share AniList requests, rather than a few at a time each paying
		// their own; they spend most of their time waiting on AniList and TMDB.
		const waitedOn = await watched.run("waited-on", {
			concurrency: 24,
			connectionString: config.databaseUrl,
			// graphile-worker opens connections as jobs need them, up to this.
			maxPoolSize: 24,
			taskList: failInvalid(JobPriority.applyTo(waitedOnTasks)),
		});

		// Episode lookups ask stream providers, not AniList, so they have workers
		// of their own rather than queueing behind layouts waiting on AniList,
		// which can number in the thousands. Episodes and their languages are
		// unknown until an entry is looked up. A lookup costs AniKoto's API a
		// request or two and spends most of its time waiting on the other sites,
		// so twelve at a time stay within AniKoto's 24 a minute, and the
		// release watchers wait behind at most a dozen of them.
		//
		// A lookup whose anime is not stored yet loads it from AniList, and those
		// loads share requests, a couple of hundred to each. So they are asked
		// for no later than current layouts, rather than at a backfill lookup's
		// own priority, where they waited behind every layout queued and held up
		// the pool while costing AniList next to nothing.
		const lookups = await watched.run("lookups", {
			concurrency: 12,
			connectionString: config.databaseUrl,
			maxPoolSize: 12,
			taskList: failInvalid({
				[lookupEpisodesTask]: (payload, helpers) =>
					aniListPriority.run(
						Math.min(helpers.job.priority, seriesStorePriority("current")),
						async () => await lookUp(payload, helpers),
					),
				// Asks the same sites as playback does, once per series, behind lookups.
				[probeSubtitlesTask]: probeLanguages,
			}),
		});

		// New episodes must show up within minutes of AniKoto carrying them, so
		// the looks on AniKoto as they air have workers of their own too. Looks
		// at the same time share one AniKoto request, and the lists they fetch
		// rarely wait on AniList.
		const releases = await watched.run("releases", {
			concurrency: 4,
			connectionString: config.databaseUrl,
			crontab: [
				`*/30 * * * * ${watchAnikotoTask} ?priority=-1`,
				`0 0 * * * ${syncScheduleTask} ?id=dub-schedule&fill=1d&priority=-1`,
			].join("\n"),
			maxPoolSize: 4,
			taskList: failInvalid(
				JobPriority.applyTo({
					[watchAnikotoTask]: watchAnikoto,
					[pollAnikotoTask]: pollAniKoto,
					[syncScheduleTask]: syncSchedule,
				}),
			),
		});

		/** Aborted once the scheduler stops, so a worker that waits to start never does. */
		const stopping = new AbortController();

		/**
		 * Starts the worker `name`, whose work runs only on a graphics card, once
		 * `test` says this machine can do it, while the other workers run. A
		 * failed test is tried again after `retryMs`, twice as long after each
		 * failure up to an hour, so a card whose driver was not ready yet, or
		 * that was failing, is used once it works. A machine where `binary` is
		 * not set, or that has no graphics card (see {@link hasRenderNode}),
		 * never tries. The test gives up once the scheduler stops. Settles with
		 * the worker, or `null` when it does not start; it never rejects.
		 */
		const startTested = async (
			name: string,
			binary: string | null,
			test: (signal: AbortSignal) => Promise<void>,
			options: Parameters<typeof watched.run>[1],
			retryMs = 10 * minute,
		): Promise<Runner | null> => {
			if (!binary) {
				console.info(`The ${name} worker does not run here: its binary is not set`);

				return null;
			}

			if (!(await hasRenderNode())) {
				console.info(
					`The ${name} worker does not run here: the scheduler sees no graphics card in /dev/dri`,
				);

				return null;
			}

			const { error: untested } = await attempt(test(stopping.signal));

			if (stopping.signal.aborted) {
				return null;
			}

			if (untested) {
				console.error(
					`The ${name} worker does not start yet, trying again in ${retryMs / minute} minutes: ${untested.message}`,
				);
			} else {
				const started = await attempt(watched.run(name, options));

				// A worker that started as the scheduler stopped stops with it.
				if (!started.error && stopping.signal.aborted) {
					const stopped = await attempt(started.data.stop());

					if (stopped.error) {
						console.error(`The ${name} worker did not stop: ${stopped.error.message}`);
					}

					return null;
				}

				if (!started.error) {
					return started.data;
				}

				console.error(
					`The ${name} worker could not start, trying again in ${retryMs / minute} minutes: ${started.error.message}`,
				);
			}

			const { error: stopped } = await attempt(
				sleep(retryMs, undefined, {
					signal: stopping.signal,
				}),
			);

			if (stopped) {
				return null;
			}

			return await startTested(name, binary, test, options, Math.min(retryMs * 2, hour));
		};

		// Listening to a dub downloads its audio and hears it on the graphics card
		// for minutes, so one runs at a time, in a queue of its own; the second
		// slot feeds the backlog meanwhile. It never runs on the processors, so
		// where whisper.cpp finds no graphics card the worker does not start,
		// and dubs stay unheard until it does.
		const listening = startTested(
			"listening",
			config.whisperBinary,
			(signal) => whisper.test(signal),
			{
				concurrency: 2,
				connectionString: config.databaseUrl,
				crontab: `*/2 * * * * ${feedRefinementsTask} ?jobKey=${feedRefinementsTask}&jobKeyMode=preserve_run_at`,
				maxPoolSize: 2,
				taskList: failInvalid({
					[feedRefinementsTask]: feedRefinements,
					[refineSubtitlesTask]: refineCues,
				}),
			},
		);

		// Looking for an episode's theme songs reads several minutes of each of
		// its videos, so one runs at a time, in a worker of its own, and never
		// holds up dub listening or catalogue work.
		const detecting = await watched.run("detecting", {
			concurrency: 1,
			connectionString: config.databaseUrl,
			maxPoolSize: 2,
			taskList: failInvalid({
				[detectSegmentsTask]: detectSegments,
			}),
		});

		// Upscaling a backdrop keeps the graphics card busy for minutes, so one
		// runs at a time, in a worker of its own. It never runs on the processors,
		// which it would hold for an hour, so where no graphics card upscales
		// correctly the worker does not start, and upscales stay queued until it
		// does.
		const upscaling = startTested(
			"upscaling",
			config.realesrganBinary,
			(signal) => upscaler.test(signal),
			{
				concurrency: 1,
				connectionString: config.databaseUrl,
				maxPoolSize: 2,
				taskList: failInvalid({
					[upscaleBackdropTask]: enlargeBackdrop,
				}),
			},
		);

		await upscales.remakeOutdated();

		return {
			promise: (async () => {
				const always = Promise.all([
					main.promise,
					waitedOn.promise,
					lookups.promise,
					releases.promise,
					detecting.promise,
				]).finally(() => {
					stopping.abort();
				});

				const tested = Promise.all(
					[listening, upscaling].map(async (starting) => {
						const runner = await starting;
						await runner?.promise;
					}),
				);

				await Promise.race([Promise.all([always, tested]), watched.stalled]);
				await watched.stop();
			})(),
			stop: async () => {
				stopping.abort();

				await Promise.all([
					main.stop(),
					waitedOn.stop(),
					lookups.stop(),
					releases.stop(),
					detecting.stop(),
					...[listening, upscaling].map(async (starting) => {
						const runner = await starting;
						await runner?.stop();
					}),
				]);
				await watched.stop();
			},
		};
	},
};
