import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { connect } from "node:net";

import { auth, profiles } from "@sora/core/auth";
import { UnknownProfileError } from "@sora/core/errors";

import { app } from "./app";

const mebibyte = 1024 * 1024;
const importPath = "/v1/profiles/7HTQ2LMXB/library/import";

/** The API as it is deployed, with no database behind it. */
class Api {
	readonly #process = Bun.spawn({
		cmd: [process.execPath, "src/main.ts"],
		cwd: `${import.meta.dir}/..`,
		env: {
			...process.env,
			HOST: "127.0.0.1",
			PORT: "0",
		},
		stdout: "pipe",
	});

	#url = "";

	async start() {
		let output = "";
		const decoder = new TextDecoder();

		for await (const chunk of this.#process.stdout) {
			output += decoder.decode(chunk);
			const listening = /listening on (?<url>\S+)\n/u.exec(output);

			if (listening?.groups?.url) {
				this.#url = listening.groups.url;

				return;
			}
		}

		throw new Error(`The API stopped before it listened: ${output}`);
	}

	async stop() {
		this.#process.kill();
		await this.#process.exited;
	}

	post(path: string, body: string | ReadableStream) {
		return fetch(new URL(path, this.#url), {
			body,
			headers: {
				"Content-Type": "application/json",
			},
			// Bun waits at shutdown for a kept connection whose request body it never read.
			keepalive: false,
			method: "POST",
		});
	}

	/** The first line of the answer to a request whose body never arrives. */
	postHeadersOnly(path: string, bodyLength: number) {
		const { promise, resolve, reject } = Promise.withResolvers<string>();
		const { hostname, port } = new URL(this.#url);

		const socket = connect(Number(port), hostname, () => {
			socket.write(
				[
					`POST ${path} HTTP/1.1`,
					`Host: ${hostname}`,
					"Content-Type: application/json",
					`Content-Length: ${bodyLength}`,
					"\r\n",
				].join("\r\n"),
			);
		});

		socket.once("data", (data) => {
			resolve(data.toString().split("\r\n")[0] ?? "");
			socket.destroy();
		});
		socket.once("error", reject);

		return promise;
	}
}

describe("the API server", () => {
	const api = new Api();

	beforeAll(() => api.start());

	afterAll(() => api.stop());

	test("lets an import over 1 MiB through to the session check", async () => {
		const body = "x".repeat(2 * mebibyte);

		const declared = await api.post(importPath, body);
		expect(declared.status).toBe(401);

		const chunked = await api.post(importPath, new Blob([body]).stream());
		expect(chunked.status).toBe(401);
	});

	test("checks the session before an import's body arrives", async () => {
		expect(await api.postHeadersOnly(importPath, 2 * mebibyte)).toContain("401");
	});

	test("refuses an import over 25 MiB", async () => {
		const response = await api.post(importPath, "x".repeat(25 * mebibyte + 1));

		expect(response.status).toBe(413);
	});

	test.each(["/v1/auth/sign-in/username", "/v1/profiles", "/v1/library/import-authorization"])(
		"refuses more than 1 MiB on %s, whether or not the length is declared",
		async (path) => {
			const body = JSON.stringify({
				password: "x".repeat(mebibyte),
				username: "someone",
			});

			const declared = await api.post(path, body);
			expect(declared.status).toBe(413);
			expect(declared.headers.get("Connection")).toBe("close");
			expect(await declared.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE" });

			const chunked = await api.post(path, new Blob([body]).stream());
			expect(chunked.status).toBe(413);
			expect(await chunked.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
		},
	);
});

describe("a signed-in import over 1 MiB", () => {
	test("is read in full, and only within the rate limit", async () => {
		const now = new Date();
		const expiresAt = new Date(now.getTime() + 60_000);

		using session = spyOn(auth.api, "getSession").mockResolvedValue({
			session: {
				createdAt: now,
				expiresAt,
				id: "session",
				token: "token",
				updatedAt: now,
				userId: "body-limit-account",
			},
			user: {
				createdAt: now,
				email: "someone@sora.invalid",
				emailVerified: true,
				id: "body-limit-account",
				name: "someone",
				updatedAt: now,
			},
		});

		using profile = spyOn(profiles, "get").mockRejectedValue(new UnknownProfileError("7HTQ2LMXB"));

		const requests = Array.from(
			{ length: 7 },
			() =>
				new Request(`http://localhost${importPath}`, {
					body: JSON.stringify({
						source: "myanimelist",
						xml: "x".repeat(2 * mebibyte),
					}),
					headers: {
						"Content-Type": "application/json",
					},
					method: "POST",
				}),
		);

		const responses = await Promise.all(requests.map((request) => app.request(request)));

		expect(session).toHaveBeenCalledTimes(7);
		// The handler looks up the profile only once the whole body has been read and is valid.
		expect(profile).toHaveBeenCalledTimes(6);
		expect(responses.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404, 404, 429]);
		expect(requests.map(({ bodyUsed }) => bodyUsed)).toEqual([
			true,
			true,
			true,
			true,
			true,
			true,
			false,
		]);
	});
});
