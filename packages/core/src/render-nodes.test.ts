import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { hasRenderNode } from "./render-nodes";

describe("hasRenderNode", () => {
	let folder = "";

	beforeEach(async () => {
		folder = await mkdtemp(path.join(tmpdir(), "sora-dri-"));
	});

	afterEach(async () => {
		await rm(folder, {
			force: true,
			recursive: true,
		});
	});

	test("finds a render node", async () => {
		await writeFile(path.join(folder, "card0"), "");
		await writeFile(path.join(folder, "renderD128"), "");

		expect(await hasRenderNode(folder)).toBe(true);
	});

	test("finds none where only a display card is listed", async () => {
		await writeFile(path.join(folder, "card0"), "");

		expect(await hasRenderNode(folder)).toBe(false);
	});

	test("finds none where the folder is missing", async () => {
		expect(await hasRenderNode(path.join(folder, "missing"))).toBe(false);
	});
});
