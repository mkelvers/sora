<script lang="ts">
	import { XIcon } from "phosphor-svelte";
	import type { Snippet } from "svelte";

	import Button from "./button.svelte";

	let {
		open = $bindable(false),
		id,
		title,
		children,
	}: {
		open?: boolean;
		id: string;
		title: string;
		children: Snippet;
	} = $props();

	let dialog: HTMLDialogElement;

	$effect(() => {
		if (open && !dialog.open) {
			dialog.showModal();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});
</script>

<dialog
	bind:this={dialog}
	{id}
	aria-labelledby="{id}-title"
	class="dialog fixed inset-0 m-auto h-fit max-h-[calc(100dvh-2.5rem)] w-180 max-w-[calc(100vw-2.5rem)] overflow-y-auto overscroll-contain border-0 bg-raised p-0 text-left text-foreground shadow-lg transition-[opacity,scale] duration-200 ease-out starting:open:scale-97 starting:open:opacity-0"
	onclose={() => (open = false)}
	{@attach (node) => {
		let pressed = false;
		const press = (event: PointerEvent) => (pressed = event.target === node);
		const dismiss = (event: MouseEvent) => {
			if (pressed && event.target === node) node.close();
		};
		node.addEventListener("pointerdown", press);
		node.addEventListener("click", dismiss);
		return () => {
			node.removeEventListener("pointerdown", press);
			node.removeEventListener("click", dismiss);
		};
	}}
>
	<Button
		variant="icon"
		class="absolute top-1.5 right-1.5"
		aria-label="Close"
		onclick={() => (open = false)}
	>
		<XIcon size="1.5rem" />
	</Button>
	<div class="px-3 pt-14 pb-6 sm:px-16 sm:pb-12">
		<h2 id="{id}-title" class="text-center text-xl font-bold">{title}</h2>
		{#if open}
			{@render children()}
		{/if}
	</div>
</dialog>

<style>
	.dialog::backdrop {
		background: rgb(0 0 0 / 60%);
	}

	:global(html:has(.dialog[open])) {
		overflow: hidden;
	}
</style>
