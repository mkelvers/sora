import { describe, expect, test } from "bun:test";
import { createCipheriv, randomBytes } from "node:crypto";

import { StreamTokenError } from "../../errors";
import { Secret } from "./secret";
import { StreamToken } from "./token";
import type { StreamTarget } from "./token";

const tokens = new StreamToken("test-secret-that-is-at-least-32-characters");

const target: StreamTarget = {
	accountId: "account",
	expiresAt: 2_000_000_000,
	headers: {
		Referer: "https://example.com/",
	},
	kind: "playlist",
	mirrors: ["https://mirror.example.com/show/master.m3u8"],
	url: "https://cdn.example.com/show/master.m3u8",
};

describe("stream tokens", () => {
	test("round-trip a target", () => {
		const token = tokens.sign(target);
		expect(tokens.verify(token, new Date(0))).toEqual(target);
	});

	test("round-trip the shifts of a retimed subtitle", () => {
		const retimed: StreamTarget = {
			...target,
			kind: "subtitle",
			shifts: [
				{
					from: 0,
					offset: 2.5,
					rate: 0,
				},
				{
					from: 438.52,
					offset: -0.019,
					rate: -0.000203,
				},
			],
		};

		expect(tokens.verify(tokens.sign(retimed), new Date(0))).toEqual(retimed);
	});

	test("read shifts without a rate, as tokens signed before rates had them, as rate 0", () => {
		const secret = "test-secret-that-is-at-least-32-characters";
		const initializationVector = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", new Secret(secret).key, initializationVector);

		const sealed = Buffer.concat([
			cipher.update(
				JSON.stringify({
					a: "account",
					e: 2_000_000_000,
					h: {},
					k: "subtitle",
					m: [],
					t: [
						[0, -1],
						[600, 12.4],
					],
					u: "https://cdn.example.com/show/en.vtt",
				}),
				"utf-8",
			),
			cipher.final(),
			cipher.getAuthTag(),
		]);

		const token = `${initializationVector.toString("base64url")}.${sealed.toString("base64url")}`;

		expect(new StreamToken(secret).verify(token, new Date(0)).shifts).toEqual([
			{
				from: 0,
				offset: -1,
				rate: 0,
			},
			{
				from: 600,
				offset: 12.4,
				rate: 0,
			},
		]);
	});

	test("round-trip the audio a dub's playlist starts with", () => {
		const dubbed: StreamTarget = {
			...target,
			audio: "en",
		};

		expect(tokens.verify(tokens.sign(dubbed), new Date(0))).toEqual(dubbed);
	});

	test("round-trip the fonts shipped beside a script, on its host or another", () => {
		const fonts: StreamTarget = {
			...target,
			fonts: [
				"https://cdn.example.com/anime/a/b/fonts/Arial%20Bold.ttf",
				"https://cdn.example.com/anime/a/b/subtitles/a:b.otf",
				"https://fonts.example.org/Cabin.ttf",
			],
			kind: "fonts",
			url: "https://cdn.example.com/anime/a/b/subtitles/track_0_eng.ass",
		};

		expect(tokens.verify(tokens.sign(fonts), new Date(0))).toEqual(fonts);
	});

	test("keep the token of a script shipping Death Note's 61 fonts short enough for a URL", () => {
		const folder =
			"https://mjmff.mysubsplay.com/anime/072b030ba126b2f4b2374f342be9ed44/6ffd6c176a9bd407bd5e0a04740b32ba";

		const token = tokens.sign({
			...target,
			fonts: Array.from(
				{
					length: 61,
				},
				(_, index) => `${folder}/fonts/A-OTF-CapieNStd-DeBold-${index}.otf`,
			),
			kind: "fonts",
			url: `${folder}/subtitles/track_0_English_Dialogue__Redc4t__eng.ass`,
		});

		expect(token.length).toBeLessThan(4096);
	});

	test("are URL-safe", () => {
		expect(tokens.sign(target)).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u);
	});

	test("show nothing of the target", () => {
		const token = tokens.sign(target);
		const everything = Buffer.from(token.replaceAll(".", ""), "base64url").toString("latin1");

		for (const secretPart of [
			"cdn.example.com",
			"mirror.example.com",
			"Referer",
			"account",
			"master.m3u8",
		]) {
			expect(token).not.toContain(secretPart);
			expect(everything).not.toContain(secretPart);
		}
	});

	test("differ between two tokens for the same target", () => {
		expect(tokens.sign(target)).not.toBe(tokens.sign(target));
	});

	test("reject a tampered token", () => {
		const [vector, sealed] = tokens.sign(target).split(".");
		const bytes = Buffer.from(sealed ?? "", "base64url");
		bytes.writeUInt8((bytes.readUInt8(3) + 1) % 256, 3);

		expect(() => tokens.verify(`${vector}.${bytes.toString("base64url")}`, new Date(0))).toThrow(
			StreamTokenError,
		);
	});

	test("reject a payload someone made up", () => {
		const forged = Buffer.from(
			JSON.stringify({
				a: "account",
				e: 2_000_000_000,
				h: {},
				k: "file",
				m: [],
				u: "http://169.254.169.254/latest/meta-data",
			}),
		).toString("base64url");

		expect(() => tokens.verify(`${forged}.${forged}`, new Date(0))).toThrow(StreamTokenError);
	});

	test("reject a token signed with another secret", () => {
		const token = new StreamToken("another-secret-that-is-at-least-32-chars").sign(target);
		expect(() => tokens.verify(token, new Date(0))).toThrow(StreamTokenError);
	});

	test("reject an expired token", () => {
		const token = tokens.sign(target);
		expect(() => tokens.verify(token, new Date(target.expiresAt * 1000))).toThrow("expired");
	});

	test("reject malformed input", () => {
		expect(() => tokens.verify("not-a-token")).toThrow(StreamTokenError);
		expect(() => tokens.verify("a.b.c")).toThrow(StreamTokenError);
	});
});
