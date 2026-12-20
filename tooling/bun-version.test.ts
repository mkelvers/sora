import { expect, test } from "bun:test";

const root = new URL("..", import.meta.url);

// Bugs of one Bun version hid behind another twice: production saved broken
// JSON, then leaked memory, while every test passed on a newer Bun.
test("production runs the Bun version the tests run on", async () => {
	const dockerfile = await Bun.file(new URL("Dockerfile", root)).text();
	const images = [...dockerfile.matchAll(/^FROM oven\/bun:(?<version>\S+)/gmu)];

	expect(images.map(({ groups }) => groups?.version)).toEqual([Bun.version]);
});

test("the workspace asks for the Bun version the tests run on", async () => {
	const manifest: unknown = await Bun.file(new URL("package.json", root)).json();

	expect(manifest).toMatchObject({
		packageManager: `bun@${Bun.version}`,
	});
});
