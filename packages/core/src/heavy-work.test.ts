import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { HeavyWork, waitsForPower } from "./heavy-work";
import { Memory } from "./memory";
import { PowerSupplies } from "./power-supplies";
import { WatchedSupplies } from "./power-supplies.fixture";

/** A stand-in for `/sys/class/power_supply` in a temporary folder, one folder per supply. */
class FakeSupplies {
	#folder = "";

	get folder() {
		return this.#folder;
	}

	async open() {
		this.#folder = await mkdtemp(path.join(tmpdir(), "sora-power-"));
	}

	async close() {
		await rm(this.#folder, {
			force: true,
			recursive: true,
		});
	}

	async add(name: string, attributes: Record<string, string>) {
		await mkdir(path.join(this.#folder, name), {
			recursive: true,
		});

		await Promise.all(
			Object.entries(attributes).map(([attribute, value]) =>
				writeFile(path.join(this.#folder, name, attribute), `${value}\n`),
			),
		);
	}

	/**
	 * Writes a `/proc/meminfo` stand-in listing `megabytes` free, beside the
	 * supplies, and returns its path.
	 */
	async meminfo(megabytes: number) {
		const file = path.join(this.#folder, "meminfo");

		await writeFile(
			file,
			`MemTotal:        5452312 kB\nMemFree:          470000 kB\nMemAvailable:    ${megabytes * 1024} kB\n`,
		);

		return file;
	}

	/** A laptop on its charger whose firmware charges the battery from 75% to 80%. */
	async laptop(capacity: number) {
		await this.add("AC", {
			online: "1",
			type: "Mains",
		});

		await this.add("BAT0", {
			capacity: String(capacity),
			charge_control_end_threshold: "80",
			charge_control_start_threshold: "75",
			status: "Not charging",
			type: "Battery",
		});
	}
}

const supplies = new FakeSupplies();

/** A machine whose free memory is unknown, as off Linux, so nothing waits for memory. */
const unknownMemory = new Memory("/nonexistent/meminfo");

beforeEach(async () => {
	await supplies.open();
});

afterEach(async () => {
	await supplies.close();
});

describe("waitsForPower", () => {
	test("never waits without a battery", () => {
		expect(waitsForPower(null, true)).toBe(false);
	});

	test("waits without a charger, whatever the charge", () => {
		const reading = {
			capacity: 100,
			onMains: false,
			rechargeBelow: 75,
		};

		expect(waitsForPower(reading, false)).toBe(true);
	});

	// Running, it stops ten points below the recharge point; waiting, it goes on back there.
	test.each([
		[65, false, false],
		[64, false, true],
		[74, true, true],
		[75, true, false],
	])("at %i%% on the charger, waiting %p, must wait: %p", (capacity, waiting, expected) => {
		const reading = {
			capacity,
			onMains: true,
			rechargeBelow: 75,
		};

		expect(waitsForPower(reading, waiting)).toBe(expected);
	});
});

describe("PowerSupplies", () => {
	test("finds no battery where the folder is missing", async () => {
		expect(await new PowerSupplies(path.join(supplies.folder, "missing")).read()).toBeNull();
	});

	test("reads the battery, the charger and the firmware's recharge point", async () => {
		await supplies.laptop(78);

		expect(await new PowerSupplies(supplies.folder).read()).toEqual({
			capacity: 78,
			onMains: true,
			rechargeBelow: 75,
		});
	});

	test("sees a charger that is listed but offline as gone", async () => {
		await supplies.laptop(78);
		await supplies.add("AC", {
			online: "0",
		});

		const reading = await new PowerSupplies(supplies.folder).read();

		expect(reading?.onMains).toBe(false);
	});

	test("goes by the battery's status where no charger is listed", async () => {
		await supplies.add("BAT0", {
			capacity: "90",
			status: "Discharging",
			type: "Battery",
		});

		expect(await new PowerSupplies(supplies.folder).read()).toEqual({
			capacity: 90,
			onMains: false,
			rechargeBelow: 95,
		});
	});

	test("skips the batteries of devices such as a mouse", async () => {
		await supplies.add("hidpp_battery_0", {
			capacity: "20",
			scope: "Device",
			type: "Battery",
		});

		expect(await new PowerSupplies(supplies.folder).read()).toBeNull();
	});

	test("fails on a battery without a capacity rather than guessing one", async () => {
		await supplies.add("BAT0", {
			type: "Battery",
		});

		await expect(new PowerSupplies(supplies.folder).read()).rejects.toThrow("reports no capacity");
	});
});

describe("Memory", () => {
	test("knows nothing where the file is missing", async () => {
		expect(await unknownMemory.available()).toBeNull();
	});

	test("reads the memory Linux can hand out, in bytes", async () => {
		expect(await new Memory(await supplies.meminfo(1800)).available()).toBe(1800 * 1024 ** 2);
	});

	test("fails on a file without MemAvailable rather than guessing", async () => {
		const file = path.join(supplies.folder, "meminfo");

		await writeFile(file, "MemTotal:        5452312 kB\n");

		await expect(new Memory(file).available()).rejects.toThrow("lists no MemAvailable");
	});
});

describe("HeavyWork", () => {
	test("runs straight away without a battery", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		expect(await work.run(["echo", "done"], { timeoutMs: 5000 })).toEqual({
			code: 0,
			stderr: "",
			stdout: "done\n",
			timedOut: false,
		});
	});

	test("hands the command its input on standard input", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		const { stdout } = await work.run(["cat"], {
			input: new TextEncoder().encode("what the dub says"),
			timeoutMs: 5000,
		});

		expect(stdout).toBe("what the dub says");
	});

	test("waits to start until the battery is back at its recharge point", async () => {
		await supplies.laptop(70);

		const work = new HeavyWork(new PowerSupplies(supplies.folder), unknownMemory, 20);
		let settled = false;

		const finished = work.run(["echo", "done"], { timeoutMs: 5000 }).finally(() => {
			settled = true;
		});

		await Bun.sleep(200);

		expect(settled).toBe(false);

		await supplies.laptop(75);
		const { stdout } = await finished;

		expect(stdout).toBe("done\n");
	});

	test("pauses a running command and does not count the pause against its timeout", async () => {
		await supplies.laptop(80);

		const work = new HeavyWork(new PowerSupplies(supplies.folder), unknownMemory, 20);
		let settled = false;

		// One process printing 1 to 5 over a quarter of a second, so a pause stops all of it.
		const finished = work
			.run(
				[
					process.execPath,
					"-e",
					"let n = 0; const t = setInterval(() => { console.log(++n); if (n === 5) clearInterval(t); }, 50);",
				],
				{
					timeoutMs: 1000,
				},
			)
			.finally(() => {
				settled = true;
			});

		await Bun.sleep(100);
		await supplies.laptop(60);
		await Bun.sleep(1200);

		expect(settled).toBe(false);

		await supplies.laptop(75);
		const { stdout, timedOut } = await finished;

		expect(stdout).toBe("1\n2\n3\n4\n5\n");
		expect(timedOut).toBe(false);
	});

	test("runs one command at a time, in the order they were asked for", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		// Prints when it starts and when it ends, 200 ms later.
		const stamped = [
			process.execPath,
			"-e",
			"console.log(Date.now()); setTimeout(() => console.log(Date.now()), 200);",
		];

		const [first, second] = await Promise.all([
			work.run(stamped, { timeoutMs: 5000 }),
			work.run(stamped, { timeoutMs: 5000 }),
		]);

		const [, firstEnded] = first.stdout.trim().split("\n").map(Number);
		const [secondStarted] = second.stdout.trim().split("\n").map(Number);

		expect(secondStarted).toBeGreaterThanOrEqual(firstEnded ?? Number.POSITIVE_INFINITY);
	});

	test("runs the next command after one that could not start", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		const [failed, ran] = await Promise.allSettled([
			work.run([path.join(supplies.folder, "no-such-command")], { timeoutMs: 5000 }),
			work.run(["echo", "done"], { timeoutMs: 5000 }),
		]);

		expect(failed.status).toBe("rejected");
		expect(ran).toEqual({
			status: "fulfilled",
			value: {
				code: 0,
				stderr: "",
				stdout: "done\n",
				timedOut: false,
			},
		});
	});

	test("does not count the wait for its turn against a command's timeout", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		const [, waited] = await Promise.all([
			work.run(["sleep", "0.4"], { timeoutMs: 5000 }),
			work.run(["echo", "done"], { timeoutMs: 200 }),
		]);

		expect(waited.timedOut).toBe(false);
		expect(waited.stdout).toBe("done\n");
	});

	test("gives up waiting for the power once its signal is aborted", async () => {
		await supplies.laptop(70);

		const work = new HeavyWork(new PowerSupplies(supplies.folder), unknownMemory, 20);
		const stopping = new AbortController();

		const finished = work.run(["echo", "done"], {
			signal: stopping.signal,
			timeoutMs: 5000,
		});

		await Bun.sleep(100);
		stopping.abort(new Error("The scheduler stops"));

		await expect(finished).rejects.toThrow("The scheduler stops");
	});

	test("does not start a command whose signal is aborted while the battery is read", async () => {
		const stopping = new AbortController();
		const startedAt = performance.now();

		const work = new HeavyWork(
			new WatchedSupplies(() => {
				stopping.abort(new Error("The scheduler stops"));
			}),
			unknownMemory,
			20,
		);

		await expect(
			work.run(["sleep", "5"], {
				signal: stopping.signal,
				timeoutMs: 10_000,
			}),
		).rejects.toThrow("The scheduler stops");
		expect(performance.now() - startedAt).toBeLessThan(2000);
	});

	test("leaves no listener on its signal once a command exits", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		const { signal } = new AbortController();
		const added = spyOn(signal, "addEventListener");
		const removed = spyOn(signal, "removeEventListener");

		await work.run(["echo", "done"], {
			signal,
			timeoutMs: 5000,
		});

		expect(added.mock.calls.length).toBeGreaterThan(0);
		expect(removed.mock.calls.length).toBe(added.mock.calls.length);
	});

	test("kills a running command once its signal is aborted", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		const stopping = new AbortController();
		const startedAt = performance.now();

		const finished = work.run(["sleep", "5"], {
			signal: stopping.signal,
			timeoutMs: 10_000,
		});

		await Bun.sleep(100);
		stopping.abort(new Error("The scheduler stops"));

		await expect(finished).rejects.toThrow("The scheduler stops");
		expect(performance.now() - startedAt).toBeLessThan(2000);
	});

	test("keeps the order when a command waiting its turn is given up", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		const stopping = new AbortController();

		// Prints when it starts and when it ends, 300 ms later.
		const stamped = [
			process.execPath,
			"-e",
			"console.log(Date.now()); setTimeout(() => console.log(Date.now()), 300);",
		];

		const first = work.run(stamped, {
			timeoutMs: 5000,
		});

		const givenUp = work.run(["echo", "given up"], {
			signal: stopping.signal,
			timeoutMs: 5000,
		});

		const third = work.run(stamped, {
			timeoutMs: 5000,
		});

		stopping.abort(new Error("The scheduler stops"));

		await expect(givenUp).rejects.toThrow("The scheduler stops");

		const [firstRan, thirdRan] = await Promise.all([first, third]);
		const [, firstEnded] = firstRan.stdout.trim().split("\n").map(Number);
		const [thirdStarted] = thirdRan.stdout.trim().split("\n").map(Number);

		expect(thirdStarted).toBeGreaterThanOrEqual(firstEnded ?? Number.POSITIVE_INFINITY);
	});

	test("still times out the running command after one waiting behind it is given up", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		const stopping = new AbortController();
		const startedAt = performance.now();

		const running = work.run(["sleep", "5"], {
			timeoutMs: 200,
		});

		const givenUp = work.run(["echo", "given up"], {
			signal: stopping.signal,
			timeoutMs: 5000,
		});

		await Bun.sleep(50);
		stopping.abort(new Error("The scheduler stops"));

		await expect(givenUp).rejects.toThrow("The scheduler stops");
		const { timedOut } = await running;

		expect(timedOut).toBe(true);
		expect(performance.now() - startedAt).toBeLessThan(2000);
	});

	test("counts a command's time from when it starts, not from the check before", async () => {
		// Checks every 300 ms; the second command starts about 250 ms after the
		// first check began, and runs 150 ms of its 200 ms.
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			300,
		);

		const [, second] = await Promise.all([
			work.run(["sleep", "0.25"], {
				timeoutMs: 5000,
			}),
			work.run(["sleep", "0.15"], {
				timeoutMs: 200,
			}),
		]);

		expect(second.timedOut).toBe(false);
	});

	test("waits to start until the machine has the memory for it", async () => {
		const file = await supplies.meminfo(1000);

		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			new Memory(file),
			20,
		);

		let settled = false;

		const finished = work.run(["echo", "done"], { timeoutMs: 5000 }).finally(() => {
			settled = true;
		});

		await Bun.sleep(200);

		expect(settled).toBe(false);

		await supplies.meminfo(2000);
		const { stdout } = await finished;

		expect(stdout).toBe("done\n");
	});

	test("starts work that fetches its input only once the memory is there", async () => {
		const file = await supplies.meminfo(1000);

		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			new Memory(file),
			20,
		);

		let settled = false;

		const allowed = work.untilAllowed().finally(() => {
			settled = true;
		});

		await Bun.sleep(200);

		expect(settled).toBe(false);

		await supplies.meminfo(2000);
		await allowed;

		expect(settled).toBe(true);
	});

	test("gives up waiting for memory once its signal is aborted", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			new Memory(await supplies.meminfo(1000)),
			20,
		);

		const stopping = new AbortController();

		const finished = work.run(["echo", "done"], {
			signal: stopping.signal,
			timeoutMs: 5000,
		});

		await Bun.sleep(100);
		stopping.abort(new Error("The scheduler stops"));

		await expect(finished).rejects.toThrow("The scheduler stops");
	});

	test("goes on when the free memory cannot be read", async () => {
		const file = path.join(supplies.folder, "meminfo");

		await writeFile(file, "garbled\n");

		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			new Memory(file),
			20,
		);

		const warned = spyOn(console, "warn").mockImplementation(() => null);

		const { stdout } = await work.run(["echo", "done"], { timeoutMs: 5000 });

		expect(stdout).toBe("done\n");
		expect(warned).toHaveBeenCalledWith(expect.stringContaining("lists no MemAvailable"));
		warned.mockRestore();
	});

	test("kills a command that runs past its timeout", async () => {
		const work = new HeavyWork(
			new PowerSupplies(path.join(supplies.folder, "missing")),
			unknownMemory,
			20,
		);

		const finished = await work.run(["sleep", "5"], { timeoutMs: 100 });

		expect(finished.timedOut).toBe(true);
		expect(finished.code).not.toBe(0);
	});
});
