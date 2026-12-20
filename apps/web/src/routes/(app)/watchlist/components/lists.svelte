<script lang="ts">
	import { goto } from "$app/navigation";
	import Button from "$lib/components/ui/button.svelte";
	import Dialog from "$lib/components/ui/dialog.svelte";
	import Dropdown from "$lib/components/ui/dropdown.svelte";
	import Sheet from "$lib/components/ui/sheet.svelte";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import type { List } from "@sora/sdk";
	import { attempt } from "@sora/shared";
	import { CaretDownIcon, PlusIcon } from "phosphor-svelte";

	import * as commands from "../lists.remote";
	import NameForm from "./name-form.svelte";

	let {
		selected,
		oncreate,
		onfail,
	}: {
		selected?: List;
		oncreate: () => void;
		onfail: (message: string) => void;
	} = $props();

	const library = getLibrary();

	let choosing = $state(false);
	let naming = $state(false);
	let creating = $state(false);

	const create = async (name: string) => {
		creating = true;

		const { data, error } = await attempt(
			commands.create({
				name,
			}),
		);

		creating = false;
		naming = false;

		if (error) {
			onfail(`Couldn't create ${name}. Try again.`);

			return;
		}

		oncreate();
		await goto(`/watchlist?list=${data.id}`, {
			reset: false,
		});
	};
</script>

{#snippet options()}
	{#each library.lists as list (list.id)}
		<Button
			variant="item"
			href={list.id === selected?.id ? "/watchlist" : `/watchlist?list=${list.id}`}
			aria-current={list.id === selected?.id ? "true" : undefined}
			data-sveltekit-reset={false}
			onclick={() => (choosing = false)}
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
