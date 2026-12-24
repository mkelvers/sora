import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

import { attempt, parseRetryAfter, second } from "@sora/shared";

import { StreamTokenError } from "../../errors";
import { blockedHosts } from "./blocked-hosts";
import { WithoutDrawings } from "./drawings";
import { Host } from "./host";
import { isBareImage } from "./segment";
import type { StreamTargetKind } from "./token";
import { StreamUpstreamError } from "./upstream-error";

/** A successful upstream response. */
export interface Upstream {
	response: Response;
	/** Final URL after redirects, used to resolve relative playlist URIs. */
	url: string;
}

/** A whole upstream body, read before any candidate host is trusted. */
export interface UpstreamBytes {
	bytes: Uint8Array<ArrayBuffer>;
	headers: Headers;
	/** Final URL after redirects, used to resolve relative playlist URIs. */
	url: string;
}

export const readBounded = async (
	response: Response,
	maximumBytes: number,
	{
		received,
		withoutDrawings = false,
	}: {
		received?: () => void;
		withoutDrawings?: boolean;
	} = {},
) => {
	if (Number(response.headers.get("Content-Length")) > maximumBytes) {
		await response.body?.cancel();
		throw new StreamUpstreamError(`Upstream body is larger than ${maximumBytes} bytes`, null);
	}

	const chunks: Uint8Array[] = [];
	const subtitles = new WithoutDrawings();
	let total = 0;

	// Leaving the loop early, as by the throw below, cancels the stream.
	for await (const chunk of response.body ?? []) {
		total += chunk.byteLength;

		if (total > maximumBytes) {
			throw new StreamUpstreamError(`Upstream body is larger than ${maximumBytes} bytes`, null);
		}

		if (withoutDrawings) {
			subtitles.push(chunk);
		} else {
			chunks.push(chunk);
		}

		received?.();
	}

	if (withoutDrawings) {
		return subtitles.bytes();
	}

	const bytes = new Uint8Array(total);
	let offset = 0;

	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}

	return bytes;
};

export class Hops {
	readonly #headers: Headers;
	readonly #timeoutMs: number;
	readonly #signal: AbortSignal | undefined;
	readonly #throttled: {
		/** How often a 429 is waited out and asked again. */
		retries: number;
		/** Whether a long `Retry-After` shuts the host out for everything else. */
		blocks: boolean;
	};

	constructor(
		headers: Headers,
		timeoutMs: number,
		signal?: AbortSignal,
		throttled?: {
			retries: number;
			blocks: boolean;
		},
	) {
		this.#headers = headers;
		this.#timeoutMs = timeoutMs;
		this.#signal = signal;

		this.#throttled = throttled ?? {
			blocks: true,
			retries: Number.POSITIVE_INFINITY,
		};
	}

	async follow(url: string, redirects = 0): Promise<Upstream> {
		const maximumRedirects = 5;

		if (redirects > maximumRedirects) {
			throw new StreamUpstreamError("Upstream stream redirected too many times", null);
		}

		const parsed = new URL(url);

		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
			throw new StreamTokenError("Stream target must use HTTP");
		}

		const host = new Host(parsed.hostname.replaceAll(/^\[|\]$/gu, "").toLowerCase());

		// Playlists come from third parties, so one could point at internal services.
		if (host.internal) {
			throw new StreamTokenError("Stream target is not a public host");
		}

		const endsAt = Date.now() + this.#timeoutMs;
		const timeout = AbortSignal.timeout(this.#timeoutMs);
		let deadline = timeout;

		if (this.#signal) {
			deadline = AbortSignal.any([this.#signal, timeout]);
		}

		const data = await this.#request(url, endsAt, deadline, this.#throttled.retries);

		const location = data.headers.get("Location");

		const redirected = data.status >= 300 && data.status < 400 && location;

		if (redirected) {
			// Each hop is re-checked, so a redirect cannot reach a private address.
			return await this.follow(new URL(location, url).toString(), redirects + 1);
		}

		if (!data.ok) {
			throw new StreamUpstreamError(
				`Upstream ${new URL(url).host} returned ${data.status}`,
				data.status,
			);
		}

		return {
			response: data,
			url,
		};
	}

	async read(
		url: string,
		kind: StreamTargetKind,
		answered: (mostBytes?: number) => void,
		maximumBytes?: number,
	): Promise<UpstreamBytes> {
		/**
		 * The most a body read in full may hold, by what it is. A host that sends
		 * more is not serving that, and reading on would fill memory until the
		 * timeout. A file or font is streamed, never read in full, so it has no limit.
		 */
		const maximumBodyBytes: Record<StreamTargetKind, number> = {
			file: Number.POSITIVE_INFINITY,
			font: Number.POSITIVE_INFINITY,
			fonts: 32 * 1024 * 1024,
			key: 64 * 1024,
			playlist: 4 * 1024 * 1024,
			script: 32 * 1024 * 1024,
			segment: 32 * 1024 * 1024,
			subtitle: 4 * 1024 * 1024,
		};

		const upstream = await this.follow(url);
		const limit = maximumBytes ?? maximumBodyBytes[kind];
		answered(Number(upstream.response.headers.get("Content-Length")) || limit);

		const body = await attempt(
			readBounded(upstream.response, limit, {
				received: () => {
					answered();
				},
				withoutDrawings: kind === "subtitle" && maximumBytes !== undefined,
			}),
		);

		if (body.error) {
			if (body.error instanceof StreamUpstreamError) {
				throw body.error;
			}

			throw new StreamUpstreamError(`Upstream ${new URL(url).host} stopped sending`, null, {
				cause: body.error,
			});
		}

		const bytes = body.data;

		// Stalling hosts sometimes close the connection instead, which reads as an empty body.
		if (bytes.byteLength === 0) {
			throw new StreamUpstreamError(`Upstream ${new URL(url).host} sent nothing`, null);
		}

		// Blocked hosts answer with an image of their own, often through a redirect.
		if (kind === "segment" && isBareImage(bytes)) {
			throw new StreamUpstreamError(
				`Upstream ${new URL(url).host} sent an image, not a segment`,
				null,
			);
		}

		return {
			bytes,
			headers: upstream.response.headers,
			url: upstream.url,
		};
	}

	async #request(
		url: string,
		endsAt: number,
		deadline: AbortSignal,
		retries: number,
	): Promise<Response> {
		/** The shortest wait before asking a host that answered 429 again, so `Retry-After: 0` is not a busy loop. */
		const minimumWaitMs = 0.5 * second;

		/**
		 * The longest a host's `Retry-After` is waited out before its 429 counts as a
		 * failure. Stream hosts behind Cloudflare answer bursts with 429 and
		 * `Retry-After: 2`, and serve again within seconds.
		 */
		const maximumWaitMs = 5 * second;

		const { host } = new URL(url);

		// The host refuses until then anyway, so the next candidate is tried at once.
		if (blockedHosts.has(host)) {
			throw new StreamUpstreamError(`Upstream ${host} is blocking Sora for now`, 429);
		}

		const { data, error } = await attempt(this.#connect(url, deadline));

		if (error) {
			throw new StreamUpstreamError(`Upstream ${host} could not be reached`, null, {
				cause: error,
			});
		}

		if (data.status !== 429) {
			return data;
		}

		// A throttled host is still up, so a short wait is worth it.
		const wait = Math.max(parseRetryAfter(data.headers.get("Retry-After")) ?? 0, minimumWaitMs);

		if (wait > maximumWaitMs) {
			if (this.#throttled.blocks) {
				blockedHosts.block(host, wait);
			}

			return data;
		}

		if (retries <= 0 || Date.now() + wait >= endsAt) {
			return data;
		}

		await data.body?.cancel();

		const waited = await attempt(
			sleep(wait, undefined, {
				signal: deadline,
			}),
		);

		if (waited.error) {
			return data;
		}

		return await this.#request(url, endsAt, deadline, retries - 1);
	}

	#connect(url: string, signal: AbortSignal): Promise<Response> {
		const { promise, resolve, reject } = Promise.withResolvers<Response>();
		const target = new URL(url);
		const outgoing = Object.fromEntries(this.#headers);
		let send = http.request;

		if (target.protocol === "https:") {
			send = https.request;
		}

		const request = send(
			target,
			{
				headers: {
					Accept: "*/*",
					"Accept-Encoding": "identity",
					"User-Agent": `Bun/${Bun.version}`,
					...outgoing,
				},
				lookup: (name, options, respond) => {
					attempt(new Host(name).lookup(options, respond));
				},
				signal,
			},
			(incoming) => {
				const received = new Headers();

				for (const [name, value] of Object.entries(incoming.headers)) {
					const values = [value].flat();

					for (const each of values) {
						if (each !== undefined) {
							received.append(name, each);
						}
					}
				}

				const status = incoming.statusCode ?? 502;
				const empty = status === 204 || status === 205 || status === 304;
				let body: ReadableStream | null = null;

				if (!empty) {
					body = Readable.toWeb(incoming);
				}

				resolve(
					new Response(body, {
						headers: received,
						status,
						statusText: incoming.statusMessage,
					}),
				);
			},
		);

		request.on("error", reject);
		request.end();

		return promise;
	}
}
