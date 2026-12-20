import { expect, test } from "bun:test";

import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

import { profile } from "./schema/auth";
import * as library from "./schema/library";

const owned = Object.values(library).flatMap((table) => {
	if (!is(table, PgTable)) {
		return [];
	}

	const config = getTableConfig(table);

	if (!config.columns.some((column) => column.name === "user_id")) {
		return [];
	}

	return [config];
});

test("finds the tables a profile owns", () => {
	expect(owned.map(({ name }) => name)).toContain("episode_progress");
});

test.each(owned.map((config) => [config.name, config] as const))(
	"%s goes with its profile",
	(_, { foreignKeys }) => {
		const deletions = foreignKeys
			.filter((key) => key.reference().foreignTable === profile)
			.map((key) => key.onDelete);

		expect(deletions).toEqual(["cascade"]);
	},
);
