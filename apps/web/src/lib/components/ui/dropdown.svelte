<script lang="ts">
	import { cn, moveMenuFocus } from "$lib/utils";
	import { Popover } from "melt/builders";
	import type { Snippet } from "svelte";

	import Button from "./button.svelte";

	let {
		alignment = "right",
		variant = "ghost",
		square = false,
		children,
		class: className,
		label,
		onclose,
		trigger,
	}: {
		children: Snippet;
		trigger: Snippet;
		label?: string;
		onclose?: () => void;
		alignment?: "left" | "right";
		variant?: "ghost" | "icon" | "primary" | "toolbar" | "text" | "nav";
		square?: boolean;
		class?: string;
	} = $props();

	const popover = new Popover({
		floatingConfig: () => {
			let placement: "bottom-start" | "bottom-end" = "bottom-end";

			if (alignment === "left") {
				placement = "bottom-start";
			}

			return {
				computePosition: {
					placement,
				},
				flip: {
					mainAxis: false,
				},
				offset: 0,
			};
		},
		focus: {
			onClose: null,
			onOpen: null,
		},
		onOpenChange: (open) => {
			if (!open) {
				onclose?.();

				return;
			}

			setTimeout(
				() =>
					document
						.querySelector<HTMLElement>(`#${popover.ids.popover} [aria-checked="true"]`)
						?.focus({
							preventScroll: true,
						}),
				0,
			);
		},
	});
</script>

<div class={cn("relative", variant === "nav" && "h-full")}>
	<Button {...popover.trigger} {variant} {square} aria-expanded={popover.open} aria-label={label}>
		{@render trigger()}
	</Button>

	<div
		{...popover.content}
		class={cn(
			"inset-auto z-10 m-0 w-56 flex-col overflow-hidden bg-raised shadow-lg open:flex",
			className,
		)}
		onkeydown={(event) => {
			if (event.key === "Escape") {
				event.currentTarget.parentElement
					?.querySelector<HTMLElement>(":scope > [data-melt-popover-trigger]")
					?.focus({
						preventScroll: true,
					});
			}
			moveMenuFocus(event);
		}}
		onclick={(event) => {
			if ((event.target as HTMLElement).closest("a, button")) {
				popover.open = false;
			}
		}}
	>
		{@render children()}
	</div>
</div>
