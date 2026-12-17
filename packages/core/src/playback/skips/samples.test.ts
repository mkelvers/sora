import { afterEach, expect, mock, spyOn, test } from "bun:test";

import { Samples } from "./samples";

afterEach(() => {
	mock.restore();
});

test("leaves no ffmpeg running when the audio stops arriving", async () => {
	const spawned = spyOn(Bun, "spawn");

	// A WAV header that promises more audio than ever comes, so ffmpeg waits for it.
	const header = Buffer.alloc(44);
	header.write("RIFF", 0);
	header.writeUInt32LE(36 + 320_000, 4);
	header.write("WAVEfmt ", 8);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(1, 22);
	header.writeUInt32LE(16_000, 24);
	header.writeUInt32LE(32_000, 28);
	header.writeUInt16LE(2, 32);
	header.writeUInt16LE(16, 34);
	header.write("data", 36);
	header.writeUInt32LE(320_000, 40);

	const chunks = async function* chunks() {
		yield Buffer.concat([header, Buffer.alloc(32_000)]);
		// Long enough for ffmpeg to start waiting for the rest.
		await Bun.sleep(500);
		throw new Error("The host hung up");
	};

	await expect(new Samples(chunks()).read()).rejects.toThrow("The host hung up");

	await Bun.sleep(500);

	// Set only once the process has ended.
	expect(spawned.mock.results[0]?.value).toHaveProperty("signalCode", expect.any(String));
});
