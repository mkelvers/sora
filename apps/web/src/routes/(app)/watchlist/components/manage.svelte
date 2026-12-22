<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Dialog from "$lib/components/ui/dialog.svelte";
	import Dropdown from "$lib/components/ui/dropdown.svelte";
	import Sheet from "$lib/components/ui/sheet.svelte";
	import { act } from "$routes/(app)/notice.svelte";
	import type { List } from "@sora/sdk";
	import { DotsThreeVerticalIcon } from "phosphor-svelte";

	import * as commands from "../lists.remote";
	import { opened } from "../watchlist.svelte";
	import NameForm from "./name-form.svelte";

	let {
		list,
	}: {
		list: List;
	} = $props();

	let choosing = $state(false);
	let naming = $state(false);
	let confirming = $state(false);
	let busy = $state(false);

	const rename = async (name: string) => {
		const { id, name: previous } = list;
		busy = true;

		await act(`Failed to rename ${previous}.`, () =>
			commands.rename({
				listId: id,
				name,
			}),
		);

		busy = false;
		naming = false;
	};

	const discard = async () => {
		const { id, name } = list;
		busy = true;

		await act(`Failed to delete ${name}.`, async () => {
			await commands.discard({
				listId: id,
			});
			opened.list = null;
		});

		busy = false;
		confirming = false;
	};
</script>

{#snippet options()}
	<Button
		variant="item"
		onclick={() => {
			choosing = false;
			naming = true;
		}}
	>
		Rename List
	</Button>
	<Button
		variant="item"
		tone="danger"
		onclick={() => {
			choosing = false;
			confirming = true;
		}}
	>
		Delete List
	</Button>
{/snippet}

<Button
	variant="icon"
	class="sm:hidden"
	aria-label="More for {list.name}"
	aria-haspopup="dialog"
	aria-controls="manage-list"
	aria-expanded={choosing}
	onclick={() => (choosing = true)}
>
	<DotsThreeVerticalIcon size="1.5rem" weight="bold" />
</Button>

<div class="max-sm:hidden">
	<Dropdown variant="icon" alignment="left" label="More for {list.name}">
		{#snippet trigger()}
			<DotsThreeVerticalIcon size="1.5rem" weight="bold" />
		{/snippet}

		{#snippet children()}
			{@render options()}
		{/snippet}
	</Dropdown>
</div>

<Sheet bind:open={choosing} id="manage-list" title={list.name}>
	{@render options()}
</Sheet>

<Dialog bind:open={naming} id="rename-list" title="Rename List">
	<NameForm
		action="Save Name"
		renaming={list}
		{busy}
		class="mt-8"
		onsubmit={rename}
		oncancel={() => (naming = false)}
	/>
</Dialog>

<Dialog bind:open={confirming} id="delete-list" title="Delete {list.name}?">
	<div class="mt-8 flex gap-2 px-4 sm:gap-3">
		<Button
			variant="primary"
			class="min-w-0 flex-1 border-danger text-danger"
			loading={busy}
			onclick={discard}
		>
			Delete List
		</Button>
		<Button variant="secondary" class="min-w-0 flex-1" onclick={() => (confirming = false)}>
			Cancel
		</Button>
	</div>
</Dialog>
