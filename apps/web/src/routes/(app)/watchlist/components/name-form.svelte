<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Input from "$lib/components/ui/input.svelte";
	import { cn } from "$lib/utils";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import type { List } from "@sora/sdk";
	import { untrack } from "svelte";

	let {
		action,
		label,
		renaming,
		busy,
		class: className,
		onsubmit,
		oncancel,
	}: {
		action: string;
		label?: string;
		renaming?: List;
		busy: boolean;
		class?: string;
		onsubmit: (name: string) => void;
		oncancel: () => void;
	} = $props();

	const library = getLibrary();

	let draft = $state(untrack(() => renaming?.name ?? ""));
	let problem = $state("");

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const name = draft.trim();

		const taken = library.lists.some(
			(list) => list.id !== renaming?.id && list.name.toLowerCase() === name.toLowerCase(),
		);

		if (!name) {
			problem = "Give your list a name.";

			return;
		}

		if (taken) {
			problem = `You already have a list called ${name}.`;

			return;
		}

		problem = "";
		onsubmit(name);
	};
</script>

<form class={cn("px-4", className)} novalidate onsubmit={submit}>
	{#if label}
		<label for="list-name" class="mb-1 block text-sm text-muted">{label}</label>
	{/if}
	<Input
		id="list-name"
		name="name"
		class="border-0 border-b px-0 sm:text-base"
		placeholder={label ? undefined : "List name"}
		maxlength={40}
		autocomplete="off"
		autofocus
		{@attach (node: HTMLInputElement) => {
			node.focus();
			node.select();
		}}
		bind:value={draft}
		aria-label={label ? undefined : "List name"}
		aria-describedby={problem ? "list-name-error" : undefined}
		aria-invalid={problem ? "true" : undefined}
	/>
	{#if problem}
		<p id="list-name-error" class="mt-2 text-sm text-danger" role="alert">{problem}</p>
	{/if}
	<div class="mt-6 flex gap-2 sm:gap-3">
		<Button type="submit" variant="primary" class="min-w-0 flex-1" loading={busy}>{action}</Button>
		<Button variant="secondary" class="min-w-0 flex-1" onclick={oncancel}>Cancel</Button>
	</div>
</form>
