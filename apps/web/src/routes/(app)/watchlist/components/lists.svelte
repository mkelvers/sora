<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Dialog from "$lib/components/ui/dialog.svelte";
	import Dropdown from "$lib/components/ui/dropdown.svelte";
	import Sheet from "$lib/components/ui/sheet.svelte";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import { act } from "$routes/(app)/notice.svelte";
	import type { List } from "@sora/sdk";
	import { CaretDownIcon, PlusIcon } from "phosphor-svelte";

	import * as commands from "../lists.remote";
	import { getLists } from "../watchlist.remote";
	import { opened } from "../watchlist.svelte";
	import NameForm from "./name-form.svelte";

	let {
		selected,
		oncreate,
	}: {
		selected?: List;
		oncreate: () => void;
	} = $props();

	const library = getLibrary();
	const saved = getLists();

	let choosing = $state(false);
	let naming = $state(false);
	let creating = $state(false);

	const create = async (name: string) => {
		creating = true;

		await act(`Failed to create ${name}.`, async () => {
			const { id } = await commands.create({
				name,
			});

			oncreate();
			opened.list = id;
		});

		creating = false;
		naming = false;
	};
</script>

{#snippet options()}
	{#if !saved.current && saved.error}
		<p class="px-5 pt-3 text-sm text-muted">Your lists couldn’t be loaded.</p>
		<Button
			variant="item"
			loading={saved.loading}
			onclick={(event: MouseEvent) => {
				event.stopPropagation();
				void saved.refresh();
			}}
		>
			Try Again
		</Button>
	{/if}
	{#each library.lists as list (list.id)}
		<Button
			variant="item"
			aria-current={list.id === selected?.id ? "true" : undefined}
			onclick={() => {
				choosing = false;
				opened.list = list.id === selected?.id ? null : list.id;
			}}
		>
			<span class="truncate">{list.name}</span>
		</Button>
	{/each}
{/snippet}

{#snippet start()}
	<Button
		variant="item"
		onclick={() => {
			choosing = false;
			naming = true;
		}}
	>
		<PlusIcon size="1rem" weight="bold" />
		New List
	</Button>
{/snippet}

<Button
	variant="toolbar"
	class="sm:hidden"
	aria-haspopup="dialog"
	aria-controls="watchlist-lists"
	aria-expanded={choosing}
	onclick={() => (choosing = true)}
>
	Lists
	<CaretDownIcon size="0.875rem" weight="fill" />
</Button>

<div class="max-sm:hidden">
	<Dropdown variant="toolbar">
		{#snippet trigger()}
			Lists
			<CaretDownIcon size="0.875rem" weight="fill" />
		{/snippet}

		{#snippet children()}
			<div class="max-h-83 overflow-y-auto overscroll-contain">
				{@render options()}
			</div>
			{@render start()}
		{/snippet}
	</Dropdown>
</div>

<Sheet bind:open={choosing} id="watchlist-lists" title="Lists">
	{@render options()}
	{@render start()}
</Sheet>

<Dialog bind:open={naming} id="create-list" title="Create List">
	<NameForm
		action="Create List"
		busy={creating}
		class="mt-8"
		onsubmit={create}
		oncancel={() => (naming = false)}
	/>
</Dialog>
