import { readdir } from "node:fs/promises";

import { attempt } from "@sora/shared";

/**
 * Whether this process sees a graphics card it can compute on: a DRM render
 * node, such as `renderD128`, in `folder`. A container sees one only when the
 * card is passed in, and that holds for its lifetime, unlike whether a driver
 * answers yet, which can change once the machine has finished starting.
 */
export const hasRenderNode = async (folder = "/dev/dri") => {
	const { data: names } = await attempt(readdir(folder));

	return names?.some((name) => name.startsWith("renderD")) ?? false;
};
