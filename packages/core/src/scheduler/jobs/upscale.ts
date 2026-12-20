import type { Task } from "graphile-worker";
import { z } from "zod";

import { upscales } from "../../series/upscale";
import { parseInput } from "../payload";

export const enlargeBackdrop: Task = async (payload) => {
	await upscales.run(
		parseInput(
			z.object({
				id: z.uuid(),
			}),
			payload,
		).id,
	);
};
