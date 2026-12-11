import { afterNavigate, goto } from "$app/navigation";
import { navigating, page } from "$app/state";
import { attempt } from "@sora/shared";
import { tick } from "svelte";

import { editedSearchHref, searchTerm } from "./search-edit";

export class Search {
	form = $state<HTMLFormElement>();
	input = $state<HTMLInputElement>();
	panel = $state<HTMLDivElement>();

	open = $state(false);
	text = $state("");
	term = $state("");
	focused = $state(false);
	dismissed = $state(false);
	active = $state<string>();
	private timer: ReturnType<typeof setTimeout> | undefined;

	onSearch = $derived(page.url.pathname === "/search");
	query = $derived(searchTerm(page.url.searchParams.get("q")));
	typing = $derived(this.text.trim() !== this.term);
	shown = $derived(
		this.focused && !this.dismissed && !this.onSearch && !!this.term && !!this.text.trim(),
	);
	activeId = $derived.by(() => {
		const highlighted = this.shown && !this.typing && this.active;

		if (!highlighted) {
			return;
		}

		return this.active;
	});

	constructor() {
		this.open = this.onSearch;
		this.text = "";

		if (this.onSearch) {
			this.text = this.query;
		}

		afterNavigate(({ to, type }) => {
			this.active = undefined;

			if (to?.url.pathname !== "/search") {
				clearTimeout(this.timer);
				this.open = false;
				this.text = "";
				this.term = "";
				this.input?.blur();

				return;
			}

			if (type !== "goto") {
				clearTimeout(this.timer);
				this.text = this.query;
			}

			this.open = true;

			if (!this.text) {
				attempt(tick().then(() => this.input?.focus()));
			}
		});
	}

	edit = () => {
		this.dismissed = false;
		this.active = undefined;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.term = this.text.trim();

			const href = editedSearchHref(this.term, page.url, navigating.to?.url);

			if (href) {
				attempt(
					goto(href, {
						replace: true,
						reset: false,
					}),
				);
			}
		}, 250);
	};

	reveal = async () => {
		this.open = true;
		this.dismissed = false;
		await tick();
		this.input?.focus();
	};

	toggle = () => {
		if (this.open) {
			clearTimeout(this.timer);
			this.open = false;
			this.input?.blur();

			if (!this.onSearch) {
				this.text = "";
				this.term = "";
			}
		} else {
			this.reveal();
		}
	};

	submit = (event: SubmitEvent) => {
		event.preventDefault();
		const value = this.text.trim();

		if (value) {
			clearTimeout(this.timer);
			attempt(goto(`/search?q=${encodeURIComponent(value)}`));
		}
	};

	keydown = (event: KeyboardEvent) => {
		if (event.key === "Escape") {
			if (this.shown) {
				this.dismissed = true;
				this.active = undefined;
			} else {
				this.input?.blur();
			}

			return;
		}

		let options: HTMLElement[] = [];

		if (this.shown && !this.typing) {
			options = [...(this.panel?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
		}

		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			if (!this.shown) {
				this.dismissed = false;

				return;
			}

			if (!options.length) {
				return;
			}

			event.preventDefault();
			let step = -1;

			if (event.key === "ArrowDown") {
				step = 1;
			}

			const count = options.length + 1;
			const current = options.findIndex((option) => option.id === this.active);
			const next = options[((current + 1 + step + count) % count) - 1];
			this.active = next?.id;
			next?.scrollIntoView({ block: "nearest" });

			return;
		}

		const selected = options.find((option) => option.id === this.active);

		if (event.key === "Enter" && selected) {
			event.preventDefault();
			selected.click();
		}
	};

	leave = (event: FocusEvent) => {
		if (event.relatedTarget instanceof Node && this.form?.contains(event.relatedTarget)) {
			return;
		}

		this.focused = false;
		this.active = undefined;

		const enteringMenu =
			event.relatedTarget instanceof Element && event.relatedTarget.closest("[data-section-menu]");

		const close = !this.text.trim() && !this.onSearch && !enteringMenu;

		if (close) {
			this.open = false;
		}
	};

	shortcut = (event: KeyboardEvent) => {
		const { target } = event;
		const modified = event.metaKey || event.ctrlKey || event.altKey;

		const typing =
			target instanceof HTMLElement &&
			(target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

		const ignored = event.key !== "/" || modified || typing;

		if (ignored) {
			return;
		}

		event.preventDefault();
		this.reveal();
	};
}
