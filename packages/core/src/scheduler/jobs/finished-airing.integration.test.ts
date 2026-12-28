import { expect, test } from "bun:test";

import { progress } from "../../library/progress/progress";
import { watchlist } from "../../library/watchlist/watchlist";
import { maximumReleaseAttempts } from "./airing-plan";
import { Airing } from "./airing.fixture";

test("completes a series whose finale was finished before AniList said it had ended", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	expect(await airing.status()).toBe("watching");

	await airing.end();

	expect(await airing.status()).toBe("completed");
});

test("keeps a series watching while its finale is not out", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.finish(1);

	await airing.end();

	expect(await airing.status()).toBe("watching");
});

test("keeps a series watching while an episode is not finished", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(2);

	await airing.end();

	expect(await airing.status()).toBe("watching");
});

test("keeps a series watching while the user is watching it again", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	await progress.rewatch(airing.id, airing.id);

	await airing.end();

	expect(await airing.status()).toBe("watching");
});

test("keeps a dropped series dropped", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	await watchlist.set(airing.id, airing.id, "dropped");

	await airing.end();

	expect(await airing.status()).toBe("dropped");
});

test("keeps a finished series the user set back to watching when it is laid out again", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	await airing.end();
	await watchlist.set(airing.id, airing.id, "watching");

	await airing.end();

	expect(await airing.status()).toBe("watching");
});

test("completes a series AniKoto stays short of, once its missing finale is given up on", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.finish(1);
	await airing.end();

	await airing.check([1], maximumReleaseAttempts - 1);
	expect(await airing.status()).toBe("watching");

	await airing.check([1], maximumReleaseAttempts);
	expect(await airing.status()).toBe("completed");
});

test("goes back to watching when a finale that was given up on turns up", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.finish(1);
	await airing.end();
	await airing.check([1], maximumReleaseAttempts);
	expect(await airing.status()).toBe("completed");

	await airing.check([1, 2], maximumReleaseAttempts);

	expect(await airing.status()).toBe("watching");
});

test("keeps a series watching while an episode AniKoto has is not listed yet", async () => {
	const airing = new Airing();
	await airing.add([1], 3);
	await airing.finish(1);
	await airing.end();

	await airing.check([1, 2], maximumReleaseAttempts);

	expect(await airing.status()).toBe("watching");
});

test("keeps a series AniKoto has all of watching when the user set it back", async () => {
	const airing = new Airing();
	await airing.add([1, 2]);
	await airing.finish(1);
	await airing.finish(2);
	await airing.end();
	await watchlist.set(airing.id, airing.id, "watching");

	await airing.check([1, 2], maximumReleaseAttempts);

	expect(await airing.status()).toBe("watching");
});

test("keeps a cancelled series watching", async () => {
	const airing = new Airing();
	await airing.add([1]);
	await airing.finish(1);
	await airing.turn("CANCELLED");

	await airing.check([1], maximumReleaseAttempts);

	expect(await airing.status()).toBe("watching");
});
