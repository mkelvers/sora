import { expect, test } from "bun:test";

import { targetOf } from "./fullscreen";

const appleVideo = {
	webkitEnterFullscreen: () => {},
};

test("the whole player goes fullscreen where the browser allows it", () => {
	expect(targetOf({ fullscreenEnabled: true }, {})).toBe("player");
	expect(targetOf({ fullscreenEnabled: true }, appleVideo)).toBe("player");
});

test("only the video goes fullscreen where elements can't", () => {
	expect(targetOf({ fullscreenEnabled: false }, appleVideo)).toBe("video");
});

test("there is no fullscreen where neither works", () => {
	expect(targetOf({ fullscreenEnabled: false }, {})).toBeUndefined();
});
