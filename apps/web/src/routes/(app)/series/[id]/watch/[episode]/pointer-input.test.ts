import { expect, test } from "bun:test";

import { PointerInput } from "./pointer-input";

class FakeControls {
	readonly calls: string[] = [];
	readonly input = new PointerInput(this);
	hidden: boolean;
	menuOpen: boolean;

	constructor({ hidden = false, menuOpen = false } = {}) {
		this.hidden = hidden;
		this.menuOpen = menuOpen;
	}

	wake = () => {
		this.calls.push("wake");
		this.hidden = false;
	};

	hold = () => {
		this.calls.push("hold");
		this.hidden = false;
	};

	dismiss = () => {
		this.calls.push("dismiss");
		this.hidden = true;
	};

	togglePlayback = () => {
		this.calls.push("playback");
	};

	toggleFullscreen = () => {
		this.calls.push("fullscreen");
	};

	press(pointerType: string) {
		this.input.onpointerdown({ pointerType });
		this.input.onpointerup({ pointerType });
	}

	click(pointerType: string) {
		this.press(pointerType);
		this.input.onclick();
	}
}

test("the first tap on hidden controls only shows them", () => {
	const controls = new FakeControls({ hidden: true });

	controls.click("touch");

	expect(controls.calls).toEqual(["wake"]);
});

test("hidden controls stay hidden until the tap is over, even when the finger wobbles", () => {
	const controls = new FakeControls({ hidden: true });

	controls.input.onpointerdown({ pointerType: "touch" });
	controls.input.onpointermove({ pointerType: "touch" });
	controls.input.onpointerup({ pointerType: "touch" });

	expect(controls.hidden).toBe(true);
	expect(controls.calls).toEqual([]);
});

test("a tap on the picture hides visible controls without touching playback", () => {
	const controls = new FakeControls();

	controls.click("touch");

	expect(controls.hidden).toBe(true);
	expect(controls.calls).toEqual(["hold", "wake", "dismiss"]);
});

test("taps on the picture alternate between showing and hiding", () => {
	const controls = new FakeControls({ hidden: true });
	const states: boolean[] = [];

	for (let tap = 0; tap < 4; tap += 1) {
		controls.click("touch");
		states.push(controls.hidden);
	}

	expect(states).toEqual([false, true, false, true]);
});

test("touching a visible control holds the controls, and letting go restarts the countdown", () => {
	const controls = new FakeControls();

	controls.input.onpointerdown({ pointerType: "touch" });
	controls.input.onpointermove({ pointerType: "touch" });
	expect(controls.calls).toEqual(["hold"]);

	controls.input.onpointerup({ pointerType: "touch" });
	expect(controls.calls).toEqual(["hold", "wake"]);
});

test("a tap beside an open menu closes it and keeps the controls up", () => {
	const controls = new FakeControls({
		hidden: true,
		menuOpen: true,
	});

	controls.input.onpointerdown({ pointerType: "touch" });
	controls.menuOpen = false;
	controls.input.onpointerup({ pointerType: "touch" });
	controls.input.onclick();

	expect(controls.hidden).toBe(false);
	expect(controls.calls).toEqual(["hold", "wake"]);
});

test("a double tap doesn't go fullscreen", () => {
	const controls = new FakeControls({ hidden: true });

	controls.click("touch");
	controls.click("touch");
	controls.input.ondblclick();

	expect(controls.calls).not.toContain("fullscreen");
});

test.each(["mouse", "pen"])("a %s wakes on movement and toggles playback on click", (pointer) => {
	const controls = new FakeControls({ hidden: true });

	controls.input.onpointermove({ pointerType: pointer });
	controls.click(pointer);
	expect(controls.calls).toEqual(["wake", "playback"]);

	controls.click(pointer);
	controls.input.ondblclick();
	expect(controls.calls).toEqual(["wake", "playback", "playback", "fullscreen"]);
});

test("a mouse click toggles playback while the controls are hidden", () => {
	const controls = new FakeControls({ hidden: true });

	controls.click("mouse");

	expect(controls.calls).toEqual(["playback"]);
});

test("a mouse click beside an open menu only closes it", () => {
	const controls = new FakeControls({ menuOpen: true });

	controls.click("mouse");

	expect(controls.calls).toEqual([]);
});
