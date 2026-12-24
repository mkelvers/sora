import { afterEach, expect, mock, spyOn, test } from "bun:test";

import { defined } from "@sora/shared";

import { Download } from "./download";
import { readahead } from "./readahead";
import type { StreamTarget } from "./token";

class Video {
	downloads = 0;
	readonly first: StreamTarget;

	constructor(name: string) {
		const targets = Array.from({ length: 40 }, (_, index): StreamTarget => ({
			accountId: "account",
			expiresAt: 0,
			headers: {},
			kind: "segment",
			mirrors: [],
			url: `http://cdn.example.com/${name}/${index}.ts`,
		}));

		this.first = defined(targets[0]);
		readahead.remember(targets);

		spyOn(Download.prototype, "segment").mockImplementation(() => {
			this.downloads += 1;

			return Promise.resolve({
				bytes: new Uint8Array(1),
				contentType: null,
			});
		});
	}
}

afterEach(() => {
	mock.restore();
});

test("fetches far ahead of a segment being played", async () => {
	const video = new Video("played");
	await readahead.read(video.first);

	expect(video.downloads).toBe(33);
});

test("fetches only a few segments for an episode that is only being prepared", async () => {
	const video = new Video("prepared");
	await readahead.read(video.first, true);

	expect(video.downloads).toBe(3);
});
