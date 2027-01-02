import { parseCrontab } from "graphile-worker";
import type { RunnerOptions } from "graphile-worker";

export const recurring = (
	lines: readonly string[],
): NonNullable<RunnerOptions["parsedCronItems"]> =>
	parseCrontab(lines.join("\n")).map((item) => ({
		...item,
		options: {
			...item.options,
			// A tick that finds its job still waiting leaves that one in its place, so a pool that
			// falls behind does not come back to a copy for every tick it missed.
			jobKey: `recurring:${item.identifier}`,
			jobKeyMode: "preserve_run_at",
		},
	}));
