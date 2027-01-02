type Pointer = Pick<PointerEvent, "pointerType">;

interface Controls {
	readonly hidden: boolean;
	readonly menuOpen: boolean;
	wake: () => void;
	hold: () => void;
	dismiss: () => void;
	togglePlayback: () => void;
	toggleFullscreen: () => void;
}

export class PointerInput {
	readonly #controls: Controls;

	#press = {
		hidden: false,
		menuOpen: false,
		touch: false,
	};

	constructor(controls: Controls) {
		this.#controls = controls;
	}

	onpointerdown = ({ pointerType }: Pointer) => {
		const { hidden, menuOpen } = this.#controls;

		this.#press = {
			hidden: hidden && !menuOpen,
			menuOpen,
			touch: pointerType === "touch",
		};

		if (this.#press.touch && !this.#press.hidden) {
			this.#controls.hold();
		}
	};

	onpointermove = ({ pointerType }: Pointer) => {
		if (pointerType !== "touch") {
			this.#controls.wake();
		}
	};

	onpointerup = ({ pointerType }: Pointer) => {
		if (pointerType === "touch" && !this.#press.hidden) {
			this.#controls.wake();
		}
	};

	onclick = () => {
		const { hidden, menuOpen, touch } = this.#press;

		if (menuOpen) {
			return;
		}

		if (!touch) {
			this.#controls.togglePlayback();
		} else if (hidden) {
			this.#controls.wake();
		} else {
			this.#controls.dismiss();
		}
	};

	ondblclick = () => {
		if (!this.#press.touch) {
			this.#controls.toggleFullscreen();
		}
	};
}
