import type { Task } from "graphile-worker";

import { edges } from "../../series/edges";

/** The graphile-worker task that measures backdrop edges left unmeasured. */
export const storeMissingTask = "store-missing-backdrop-edges";

export const storeMissing: Task = async (_payload, helpers) => {
	const { stored, failed } = await edges.storeMissing();

	if (stored + failed > 0) {
		helpers.logger.info(`Measured ${stored} backdrop edges; ${failed} failed`);
	}
};
