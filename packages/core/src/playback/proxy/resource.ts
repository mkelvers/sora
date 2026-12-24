import { config } from "../../config";
import { Script } from "../subtitles/ass";
import { FontFiles } from "./font";
import { rewrite, withDefaultAudio } from "./playlist";
import { readahead } from "./readahead";
import { isDisguised, unwrapDisguised } from "./segment";
import { cleanWebVtt, paceWebVtt, retimeWebVtt } from "./subtitle";
import { StreamToken } from "./token";
import type { StreamTarget } from "./token";
import { fetchTarget, largestSubtitleBytes, playlistHostMirrors, readTarget } from "./upstream";
import { StreamUpstreamError } from "./upstream-error";

export class Resource {
	readonly #target: StreamTarget;

	constructor(target: StreamTarget) {
		this.#target = target;
	}

	async whole(preparing?: boolean) {
		const segment = await readahead.read(this.#target, preparing);

		const headers = new Headers({
			"Cache-Control": "private, max-age=3600",
			"Content-Length": String(segment.bytes.byteLength),
		});

		if (segment.contentType) {
			headers.set("Content-Type", segment.contentType);
		}

		return new Response(segment.bytes, {
			headers,
			status: 200,
		});
	}

	async playlist(signal: AbortSignal | undefined) {
		/** Playlists are buffered for rewriting; anything larger is not a playlist. */
		const maximumBytes = 4 * 1024 * 1024;

		const target = this.#target;
		const upstream = await readTarget(target, signal);

		if (upstream.bytes.byteLength > maximumBytes) {
			throw new StreamUpstreamError("Upstream playlist is too large", null);
		}

		const decoded = new TextDecoder().decode(upstream.bytes);

		if (!decoded.trimStart().startsWith("#EXTM3U")) {
			throw new StreamUpstreamError("Upstream did not return an HLS playlist", null);
		}

		let content = decoded;

		if (target.audio) {
			content = withDefaultAudio(decoded, target.audio);
		}

		// Children inherit the parent's headers and expiry, so a playlist cannot be
		// used to mint tokens that outlive the one the client was given.
		const segments: StreamTarget[] = [];

		const rewritten = rewrite(content, upstream.url, (url, kind) => {
			const child: StreamTarget = {
				accountId: target.accountId,
				expiresAt: target.expiresAt,
				headers: target.headers,
				kind,
				mirrors: playlistHostMirrors(url, upstream.url, [target.url, ...target.mirrors]),
				url,
			};

			if (kind === "segment") {
				segments.push(child);
			}

			return new StreamToken(config.streamSigningSecret).sign(child);
		});

		readahead.remember(segments);

		return new Response(rewritten, {
			headers: {
				// Live playlists change; media playlists for VOD are cheap to refetch.
				"Cache-Control": "no-cache",
				"Content-Type": "application/vnd.apple.mpegurl",
			},
			status: 200,
		});
	}

	async small(signal: AbortSignal | undefined) {
		/** The signature a WebVTT file starts with, after an optional byte order mark. */
		const webVttHeader = /^﻿?WEBVTT/u;

		const target = this.#target;
		let maximumBytes: number | undefined;

		if (target.kind === "subtitle") {
			maximumBytes = largestSubtitleBytes;
		}

		const upstream = await readTarget(target, signal, maximumBytes);
		let text = "";

		if (target.kind === "subtitle") {
			text = new TextDecoder().decode(upstream.bytes);
		}

		if (target.shifts || webVttHeader.test(text)) {
			const cleaned = cleanWebVtt(text);
			let body = cleaned;

			if (target.shifts) {
				body = paceWebVtt(retimeWebVtt(cleaned, target.shifts));
			}

			return new Response(body, {
				headers: {
					"Cache-Control": "private, max-age=3600",
					"Content-Type": "text/vtt; charset=utf-8",
				},
				status: 200,
			});
		}

		const headers = new Headers({
			"Cache-Control": "private, max-age=3600",
			"Content-Length": String(upstream.bytes.byteLength),
		});

		const contentType = upstream.headers.get("Content-Type");

		if (contentType) {
			headers.set("Content-Type", contentType);
		}

		// Hosts serve WebVTT as octet-stream, which browsers may refuse for <track>.
		if (target.kind === "subtitle" && new URL(target.url).pathname.endsWith(".vtt")) {
			headers.set("Content-Type", "text/vtt; charset=utf-8");
		}

		return new Response(upstream.bytes, {
			headers,
			status: 200,
		});
	}

	async script(signal: AbortSignal | undefined) {
		const target = this.#target;
		const upstream = await readTarget(target, signal, largestSubtitleBytes);
		let body = new TextDecoder().decode(upstream.bytes);

		if (target.shifts) {
			body = new Script(body).retime(target.shifts);
		}

		return new Response(body, {
			headers: {
				"Cache-Control": "private, max-age=3600",
				"Content-Type": "text/plain; charset=utf-8",
			},
			status: 200,
		});
	}

	async fonts(signal: AbortSignal | undefined) {
		const target = this.#target;
		const upstream = await readTarget(target, signal, largestSubtitleBytes);
		const used = new Script(new TextDecoder().decode(upstream.bytes)).fonts;
		const { complete, urls } = new FontFiles(target.fonts ?? []).for(used);
		const token = new StreamToken(config.streamSigningSecret);

		return Response.json(
			{
				complete,
				// Tokens are relative to this one, under the same route.
				fonts: urls.map((url) =>
					token.sign({
						accountId: target.accountId,
						expiresAt: target.expiresAt,
						headers: target.headers,
						kind: "font",
						// Another host would only be throttled by the same 429.
						mirrors: [],
						url,
					}),
				),
			},
			{
				headers: {
					"Cache-Control": "private, max-age=3600",
				},
			},
		);
	}

	async stream(range: string | null, signal: AbortSignal | undefined) {
		const target = this.#target;
		const upstream = await fetchTarget(target, range, signal);

		const headers = new Headers({
			"Cache-Control": "private, max-age=3600",
		});

		for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"]) {
			const value = upstream.response.headers.get(name);

			if (value) {
				headers.set(name, value);
			}
		}

		// Some hosts disguise TS segments as images to pass CDN filters. Strict
		// players (AVPlayer, ExoPlayer) reject that type, so restore the real one.
		const contentType = headers.get("Content-Type");

		const disguised =
			target.kind === "segment" && contentType && /^(?:image|text)\//iu.test(contentType);

		if (disguised) {
			headers.set("Content-Type", "video/mp2t");
		}

		// A ranged response cannot be unwrapped without breaking its byte offsets.
		const whole = target.kind === "segment" && upstream.response.status === 200;
		const { body } = upstream.response;

		if (!whole || !body) {
			return new Response(body, {
				headers,
				status: upstream.response.status,
			});
		}

		const reader = body.getReader();
		const first = await reader.read();

		if (first.done) {
			return new Response(null, {
				headers,
				status: 200,
			});
		}

		if (isDisguised(first.value)) {
			const chunks = [first.value];
			reader.releaseLock();

			for await (const chunk of body) {
				chunks.push(chunk);
			}

			const segment = unwrapDisguised(Buffer.concat(chunks));
			headers.set("Content-Type", "video/mp2t");
			headers.set("Content-Length", String(segment.byteLength));

			return new Response(segment, {
				headers,
				status: 200,
			});
		}

		return new Response(
			new ReadableStream<Uint8Array>({
				cancel(reason) {
					return reader.cancel(reason);
				},
				async pull(controller) {
					const chunk = await reader.read();

					if (chunk.done) {
						controller.close();
					} else {
						controller.enqueue(chunk.value);
					}
				},
				start(controller) {
					controller.enqueue(first.value);
				},
			}),
			{
				headers,
				status: 200,
			},
		);
	}
}
