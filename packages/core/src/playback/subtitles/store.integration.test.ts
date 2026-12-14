import { describe, expect, test } from "bun:test";

import { db } from "../../database/client";
import { getRefinement } from "./store";

describe("the migration that gave timeline shifts a rate", () => {
	test("gives every stored shift rate 0, and keeps a rate a shift already has", async () => {
		await db.$client.unsafe(`
			insert into subtitle_refinement (key, attempted_at, anchors, shifts) values
				('test-shift-rate-before', now(), '[]', '[{"from": 0, "offset": -0.22}, {"from": 600, "offset": 12.4}]'),
				('test-shift-rate-after', now(), '[]', '[{"from": 0, "offset": -0.02, "rate": -0.000203}]')
		`);

		const migration = await Bun.file(
			new URL("../../../drizzle/0085_shift_rate.sql", import.meta.url),
		).text();

		await db.$client.unsafe(migration);

		const before = await getRefinement("test-shift-rate-before");
		const after = await getRefinement("test-shift-rate-after");

		expect(before?.refinement?.shifts).toEqual([
			{
				from: 0,
				offset: -0.22,
				rate: 0,
			},
			{
				from: 600,
				offset: 12.4,
				rate: 0,
			},
		]);
		expect(after?.refinement?.shifts).toEqual([
			{
				from: 0,
				offset: -0.02,
				rate: -0.000203,
			},
		]);
	});

	test("reads a shift stored without a rate after the migration as rate 0", async () => {
		await db.$client.unsafe(`
			insert into subtitle_refinement (key, attempted_at, anchors, shifts) values
				('test-shift-rate-late', now(), '[]', '[{"from": 0, "offset": 1.5}]')
		`);

		const late = await getRefinement("test-shift-rate-late");

		expect(late?.refinement?.shifts).toEqual([
			{
				from: 0,
				offset: 1.5,
				rate: 0,
			},
		]);
	});
});
