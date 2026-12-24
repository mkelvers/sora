import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { attempt } from "@sora/shared";
import { z } from "zod";

import { StreamTokenError } from "../../errors";
import type { TimelineShift } from "../streams/align";
import { Secret } from "./secret";

/**
 * `file` is a progressive video. `subtitle` and `script`, an ASS script, may be
 * retimed by `shifts`. `fonts` lists the fonts its script uses, and `font` is one.
 */
export type StreamTargetKind =
	| "playlist"
	| "segment"
	| "subtitle"
	| "key"
	| "file"
	| "script"
	| "fonts"
	| "font";

/** An upstream resource the proxy is authorized to fetch. */
export interface StreamTarget {
	url: string;
	kind: StreamTargetKind;
	/** Request headers the upstream requires, typically `Referer`. */
	headers: Record<string, string>;
	/** Alternative URLs for the same resource, tried in order if `url` fails. */
	mirrors: string[];
	/** The account the token was issued to; nobody else may use it. */
	accountId: string;
	/** Unix time in seconds after which the token is rejected. */
	expiresAt: number;
	/** For a subtitle made for another encode, how to move its cues onto this one. */
	shifts?: TimelineShift[];
	/** For a master playlist, the BCP 47 language of the audio players should start with, such as a dub's `en`. */
	audio?: string;
	/** For `fonts`, every font file shipped beside the script `url` names. */
	fonts?: string[];
}

export class StreamToken {
	static readonly #schema = z.object({
		a: z.string().min(1),
		e: z.number().int().positive(),
		/** Font files, relative to `u` to keep the token short enough for a URL. */
		f: z.array(z.string().min(1)).optional(),
		h: z.record(z.string(), z.string()),
		k: z.enum(["playlist", "segment", "subtitle", "key", "file", "script", "fonts", "font"]),
		l: z.string().min(1).optional(),
		m: z.array(
			z.url({
				protocol: /^https?$/u,
			}),
		),
		/** Tokens signed before shifts had a rate carry `[from, offset]`, read as rate 0. */
		t: z
			.array(
				z.union([z.tuple([z.number(), z.number(), z.number()]), z.tuple([z.number(), z.number()])]),
			)
			.optional(),
		u: z.url({
			protocol: /^https?$/u,
		}),
	});

	static readonly #tagLength = 16;

	readonly #secret: Secret;

	static #relative(base: string, target: string) {
		const from = new URL(base);
		const to = new URL(target);

		const elsewhere = from.origin !== to.origin || to.search || to.hash;

		if (elsewhere) {
			return to.toString();
		}

		const folders = from.pathname.split("/").slice(0, -1);
		const segments = to.pathname.split("/");
		let shared = 0;

		while (shared < folders.length && folders[shared] === segments[shared]) {
			shared += 1;
		}

		// `./` keeps a name with a colon from reading as a scheme.
		return [".", ...folders.slice(shared).map(() => ".."), ...segments.slice(shared)].join("/");
	}

	constructor(secret: string) {
		this.#secret = new Secret(secret);
	}

	sign(target: StreamTarget): string {
		const initializationVector = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", this.#secret.key, initializationVector);

		const sealed = Buffer.concat([
			cipher.update(
				JSON.stringify({
					a: target.accountId,
					e: target.expiresAt,
					f: target.fonts?.map((font) => StreamToken.#relative(target.url, font)),
					h: target.headers,
					k: target.kind,
					l: target.audio,
					m: target.mirrors,
					t: target.shifts?.map(({ from, offset, rate }) => [from, offset, rate]),
					u: target.url,
				}),
				"utf-8",
			),
			cipher.final(),
			cipher.getAuthTag(),
		]);

		return `${initializationVector.toString("base64url")}.${sealed.toString("base64url")}`;
	}

	verify(token: string, now = new Date()): StreamTarget {
		const [encodedVector, encodedSealed, ...rest] = token.split(".");

		const malformed = !encodedVector || !encodedSealed || rest.length > 0;

		if (malformed) {
			throw new StreamTokenError("Malformed stream token");
		}

		const initializationVector = Buffer.from(encodedVector, "base64url");
		const sealed = Buffer.from(encodedSealed, "base64url");

		if (initializationVector.length !== 12 || sealed.length <= StreamToken.#tagLength) {
			throw new StreamTokenError("Malformed stream token");
		}

		const { data: json, error: unsealError } = attempt(() => {
			const decipher = createDecipheriv("aes-256-gcm", this.#secret.key, initializationVector);
			decipher.setAuthTag(sealed.subarray(sealed.length - StreamToken.#tagLength));

			return Buffer.concat([
				decipher.update(sealed.subarray(0, sealed.length - StreamToken.#tagLength)),
				decipher.final(),
			]).toString("utf-8");
		}, Error);

		if (unsealError) {
			throw new StreamTokenError("Stream token is not valid");
		}

		const { data, error } = attempt(() => JSON.parse(json), SyntaxError);

		if (error) {
			throw new StreamTokenError("Stream token payload is not JSON");
		}

		const parsed = StreamToken.#schema.safeParse(data);

		if (!parsed.success) {
			throw new StreamTokenError("Stream token payload is invalid");
		}

		if (parsed.data.e * 1000 <= now.getTime()) {
			throw new StreamTokenError("Stream token has expired");
		}

		return {
			accountId: parsed.data.a,
			audio: parsed.data.l,
			expiresAt: parsed.data.e,
			fonts: parsed.data.f?.map((font) => new URL(font, parsed.data.u).toString()),
			headers: parsed.data.h,
			kind: parsed.data.k,
			mirrors: parsed.data.m,
			shifts: parsed.data.t?.map(([from, offset, rate = 0]) => ({
				from,
				offset,
				rate,
			})),
			url: parsed.data.u,
		};
	}
}
