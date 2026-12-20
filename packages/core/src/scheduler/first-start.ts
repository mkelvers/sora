import { sequence } from "@sora/shared";
import type { Json } from "@sora/shared";
import { consoleLogFactory, Logger } from "graphile-worker";
import type { Runner } from "graphile-worker";

import { animeIndex } from "../catalog/queries/search";
import { syncProvidersTask } from "./jobs/catalogs";
import { syncScheduleTask } from "./jobs/dubs";
import { syncIndexTask } from "./jobs/search";
import { syncWeeksTask } from "./jobs/timetables";

/**
 * What a fresh catalogue needs first: the search index and provider
 * catalogues read whole, and the release timetable. Full syncs, so a sync cut
 * short by a restart starts over instead of only catching up on changes.
 */
const firstJobs: [task: string, payload: Record<string, Json> | null][] = [
	[
		syncIndexTask,
		{
			full: true,
		},
	],
	[
		syncProvidersTask,
		{
			full: true,
		},
	],
	[syncWeeksTask, null],
	[syncScheduleTask, null],
];

/**
 * Fills a fresh database right away, since graphile-worker doesn't run a new crontab line until
 * its time comes.
 * Does nothing once the search index has finished a full sync.
 */
export const fillEmptyCatalog = async (runner: Runner) => {
	if (await animeIndex.complete()) {
		return;
	}

	await sequence.all(firstJobs, async ([task, payload]) => {
		await runner.addJob(task, payload, {
			jobKey: `first-start:${task}`,
			jobKeyMode: "unsafe_dedupe",
			priority: -1,
		});
	});

	const logger = new Logger(consoleLogFactory).scope({
		label: "first-start",
	});

	logger.info(
		`The catalogue was never filled; queued ${firstJobs.map(([task]) => task).join(", ")}`,
	);
};
