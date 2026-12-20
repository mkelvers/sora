<script lang="ts">
	import { goto } from "$app/navigation";
	import Button from "$lib/components/ui/button.svelte";
	import Dialog from "$lib/components/ui/dialog.svelte";
	import Dropdown from "$lib/components/ui/dropdown.svelte";
	import Sheet from "$lib/components/ui/sheet.svelte";
	import type { List } from "@sora/sdk";
	import { attempt } from "@sora/shared";
	import { DotsThreeVerticalIcon } from "phosphor-svelte";

	import * as commands from "../lists.remote";
	import NameForm from "./name-form.svelte";

	let {
		list,
		onfail,
	}: {
		list: List;
		onfail: (message: string) => void;
	} = $props();

	let choosing = $state(false);
	let naming = $state(false);
	let confirming = $state(false);
	let busy = $state(false);

	const rename = async (name: string) => {
		const previous = list.name;
		busy = true;

		const { error } = await attempt(
			commands.rename({
				listId: list.id,
				name,
			}),
		);

		busy = false;
		naming = false;

		if (error) {
			onfail(`Couldn't rename ${previous}. Try again.`);
		}
	};

	const discard = async () => {
		const { id, name } = list;
		busy = true;

		const { error } = await attempt(
			commands.discard({
				listId: id,
			}),
		);

		busy = false;
		confirming = false;

		if (error) {
			onfail(`Couldn't delete ${name}. Try again.`);

			return;
		}

		await goto("/watchlist", {
			replace: true,
		});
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
