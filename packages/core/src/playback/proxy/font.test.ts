import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import http from "node:http";

import { z } from "zod";

import { config } from "../../config";
import { FontFiles } from "./font";
import { createStreamToken, serveStream } from "./proxy";
import { StreamToken } from "./token";

/** The local server that stands in for the public host. */
interface FakeHost {
	server: ReturnType<typeof Bun.serve> | undefined;
}

const fake: FakeHost = {
	server: undefined,
};

afterEach(async () => {
	await fake.server?.stop(true);
	fake.server = undefined;
	mock.restore();
});

/** An episode's folder on the subtitle host, as MegaPlay lays it out. */
class Folder {
	readonly url = "http://cdn.example.com/anime/a/b";

	fonts(...names: string[]) {
		return names.map((name) => `${this.url}/fonts/${name}`);
	}

	/** Serves `files`, by path under this folder, in place of the public host. */
	serve(files: Record<string, string>) {
		const realRequest = http.request;

		fake.server = Bun.serve({
			fetch: (request) => {
				const path = decodeURIComponent(new URL(request.url).pathname);
				const file = files[path.replace(`${new URL(this.url).pathname}/`, "")];

				if (file === undefined) {
					return new Response("Not found", {
						status: 404,
					});
				}

				return new Response(file);
			},
			port: 0,
		});

		const local = fake.server.url;

		spyOn(http, "request").mockImplementation(
			(
				url: string | URL | http.RequestOptions,
				options?: http.RequestOptions | ((response: http.IncomingMessage) => void),
				onResponse?: (response: http.IncomingMessage) => void,
			) => {
				if (!(url instanceof URL)) {
					throw new TypeError("The stream request must pass a URL");
				}

				if (!options || !("headers" in options)) {
					throw new TypeError("The stream request must pass options with headers");
				}

				return realRequest(
					new URL(`${url.pathname}${url.search}`, local),
					{
						...options,
						lookup: undefined,
					},
					onResponse,
				);
			},
		);
	}
}

const folder = new Folder();

describe("FontFiles", () => {
	test("picks the files whose names start with a family the script uses", () => {
		expect(
			new FontFiles(folder.fonts("Arial.ttf", "Cabin%20Bold.ttc", "GandhiSans-Bold.OTF")).for(
				new Set(["gandhi sans", "cabin"]),
			),
		).toEqual({
			complete: true,
			urls: folder.fonts("Cabin%20Bold.ttc", "GandhiSans-Bold.OTF"),
		});
	});

	test("reads past the number MegaPlay adds and the weight Windows adds", () => {
		expect(
			new FontFiles(
				folder.fonts("Oxanium-SemiBold_0.ttf", "timesbd.ttf", "times.ttf", "Calibri.ttf"),
			).for(new Set(["oxanium semibold", "times new roman"])),
		).toEqual({
			complete: true,
			urls: folder.fonts("Oxanium-SemiBold_0.ttf", "timesbd.ttf", "times.ttf"),
		});
	});

	test("leaves out the 20 MB Arial Unicode MS, a family of its own, unless a script uses it", () => {
		const set = folder.fonts("arial-unicode-ms-bold.ttf", "arial.ttf", "arialbd.ttf");

		expect(new FontFiles(set).for(new Set(["arial"]))).toEqual({
			complete: true,
			urls: folder.fonts("arial.ttf", "arialbd.ttf"),
		});
		expect(new FontFiles(set).for(new Set(["arial unicode ms"])).urls).toEqual(set);
	});

	test("finds a family inside a longer name, as Death Note's Amerigo BT in a site's download", () => {
		const set = folder.fonts(
			"ufonts.com_amerigo-bt-bold.ttf",
			"100%.ttf",
			...Array.from(
				{
					length: 12,
				},
				(_, index) => `Font${index}.ttf`,
			),
		);

		expect(new FontFiles(set).for(new Set(["amerigo bt", "100"]))).toEqual({
			complete: true,
			urls: folder.fonts("ufonts.com_amerigo-bt-bold.ttf", "100%.ttf"),
		});
	});

	test("sends a short set whole when a family matches no file, so libass can read their names", () => {
		const set = folder.fonts("ar.ttf", "deathfont.ttf");

		expect(new FontFiles(set).for(new Set(["arial", "death font ver1.0"]))).toEqual({
			complete: true,
			urls: set,
		});
	});

	test("sends only the files it can name from a long set, and says one is missing", () => {
		const set = folder.fonts(
			"ar.ttf",
			...Array.from(
				{
					length: 12,
				},
				(_, index) => `Font${index}.ttf`,
			),
		);

		expect(new FontFiles(set).for(new Set(["arial", "font3"]))).toEqual({
			complete: false,
			urls: folder.fonts("Font3.ttf"),
		});
	});
});

const script = `[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Gandhi Sans,75
Style: Unused,Arial,75

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:11.29,0:00:13.21,Default,,0,0,0,,{\\fnCabin}Captain
Dialogue: 0,0:22:05.98,0:22:15.99,Default,,0,0,0,,{\\p1\\pos(0,940)}m 2 0 l 1920 0 1920 160 0 160`;

const accountId = "account";

test("answers with tokens for the fonts a script uses, each with no other host to try", async () => {
	folder.serve({
		"subtitles/track_0_eng.ass": script,
	});

	const token = createStreamToken(
		`${folder.url}/subtitles/track_0_eng.ass`,
		"fonts",
		{},
		{
			accountId,
			fonts: folder.fonts("Arial.ttf", "Cabin%20Bold.ttc", "GandhiSans-Bold.OTF"),
			mirrors: ["http://other.example.com/anime/a/b/subtitles/track_0_eng.ass"],
		},
	);

	const response = await serveStream(token, {
		accountId,
		range: null,
	});

	const body = z
		.object({
			complete: z.boolean(),
			fonts: z.array(z.string()),
		})
		.parse(await response.json());

	const tokens = new StreamToken(config.streamSigningSecret);

	expect(body.complete).toBe(true);
	expect(
		body.fonts.map((font) => {
			const target = tokens.verify(font);

			return `${target.kind} ${target.url} ${target.mirrors.length}`;
		}),
	).toEqual([
		`font ${folder.url}/fonts/Cabin%20Bold.ttc 0`,
		`font ${folder.url}/fonts/GandhiSans-Bold.OTF 0`,
	]);
});

test("serves a dub's script moved by its shifts, drawings and all", async () => {
	folder.serve({
		"subtitles/track_0_eng.ass": script,
	});

	const token = createStreamToken(
		`${folder.url}/subtitles/track_0_eng.ass`,
		"script",
		{},
		{
			accountId,
			shifts: [
				{
					from: 0,
					offset: 1,
					rate: 0,
				},
			],
		},
	);

	const response = await serveStream(token, {
		accountId,
		range: null,
	});

	expect(await response.text()).toBe(
		script
			.replace("0:00:11.29,0:00:13.21", "0:00:12.29,0:00:14.21")
			.replace("0:22:05.98,0:22:15.99", "0:22:06.98,0:22:16.99"),
	);
});
