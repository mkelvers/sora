import { timingSafeEqual } from "node:crypto";

import { config } from "../../config";

export const isWebKey = (supplied: string | undefined) => {
	const given = Buffer.from(supplied ?? "");
	const expected = Buffer.from(config.webClientKey);

	return given.length === expected.length && timingSafeEqual(given, expected);
};
