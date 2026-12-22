import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import http from "node:http";

import { createStreamToken, serveStream } from "./proxy";

/** Public-looking hosts, played by one local server because the proxy refuses private addresses. */
class Hosts {
	readonly requested: string[] = [];
	readonly #server: ReturnType<typeof Bun.serve>;

	/** Serves `pages`, keyed by host and path; the `blocked` host answers 429 to everything. */
	constructor(pages: Record<string, string>, blocked: string) {
		this.#server = Bun.serve({
			fetch: (request) => {
				const address = new URL(request.url).pathname.slice(1);
				this.requested.push(address);

				if (address.startsWith(`${blocked}/`)) {
					return new Response("error code: 1015", {
						headers: { "Retry-After": "2936" },
						status: 429,
					});
				}

				const page = pages[address];

				if (page === undefined) {
					return new Response("Not found", { status: 404 });
				}

				return new Response(page);
			},
			port: 0,
		});

		const realRequest = http.request;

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
					new URL(`/${url.host}${url.pathname}`, this.#server.url),
					{
						...options,
						lookup: undefined,
					},
					onResponse,
				);
			},
		);
	}

	/** A segment on the blocked host that the spare one has too. */
	static spared(number: number) {
		return createStreamToken(
			`http://blocked.example/show/seg-${number}.ts`,
			"segment",
			{},
			{
				accountId: "account",
				mirrors: [`http://spare.example/show/seg-${number}.ts`],
			},
		);
	}

	static async play(token: string) {
		const response = await serveStream(token, {
			accountId: "account",
			range: null,
		});

		const body = await response.text();

		return {
			body,
			child: body.split("\n").find((line) => line && !line.startsWith("#")) ?? "",
		};
	}

	async stop() {
		await this.#server.stop(true);
	}
}

interface Running {
	hosts: Hosts | undefined;
}

const running: Running = {
	hosts: undefined,
};

afterEach(async () => {
	mock.restore();
	setSystemTime();
	await running.hosts?.stop();
	running.hosts = undefined;
});

test("plays a segment from another server when its host blocks Sora, as nekotube.cc did for Shangri-La Frontier episode 1", async () => {
	const hosts = new Hosts(
		{
			"first.example/show/index.m3u8":
				"#EXTM3U\n#EXTINF:6,\nhttp://shard.example/show/seg-1.webp\n#EXT-X-ENDLIST",
			"first.example/show/master.m3u8": "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1878072\nindex.m3u8",
			"second.example/show/seg-1.webp": "segment",
		},
		"shard.example",
	);

	running.hosts = hosts;

	const master = createStreamToken(
		"http://first.example/show/master.m3u8",
		"playlist",
		{},
		{
			accountId: "account",
			mirrors: ["http://second.example/show/master.m3u8"],
		},
	);

	const { child: variant } = await Hosts.play(master);
	const { child: segment } = await Hosts.play(variant);
	const { body } = await Hosts.play(segment);

	expect(body).toBe("segment");
	expect(hosts.requested).toEqual([
		"first.example/show/master.m3u8",
		"first.example/show/index.m3u8",
		"shard.example/show/seg-1.webp",
		"first.example/show/seg-1.webp",
		"second.example/show/seg-1.webp",
	]);
});

test("leaves a host that blocks Sora alone until its Retry-After has passed", async () => {
	const hosts = new Hosts(
		{
			"spare.example/show/seg-1.ts": "one",
			"spare.example/show/seg-2.ts": "two",
			"spare.example/show/seg-3.ts": "three",
		},
		"blocked.example",
	);

	running.hosts = hosts;

	const first = await Hosts.play(Hosts.spared(1));
	const second = await Hosts.play(Hosts.spared(2));
	setSystemTime(Date.now() + 2937 * 1000);
	const third = await Hosts.play(Hosts.spared(3));

	expect([first.body, second.body, third.body]).toEqual(["one", "two", "three"]);
	expect(hosts.requested).toEqual([
		"blocked.example/show/seg-1.ts",
		"spare.example/show/seg-1.ts",
		"spare.example/show/seg-2.ts",
		"blocked.example/show/seg-3.ts",
		"spare.example/show/seg-3.ts",
	]);
});
