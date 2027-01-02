<script lang="ts">
	import LoadFailed from "$lib/components/load-failed.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Dialog from "$lib/components/ui/dialog.svelte";
	import Tooltip from "$lib/components/ui/tooltip.svelte";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import { act, notice } from "$routes/(app)/notice.svelte";
	import NameForm from "$routes/(app)/watchlist/components/name-form.svelte";
	import * as commands from "$routes/(app)/watchlist/lists.remote";
	import { getLists } from "$routes/(app)/watchlist/watchlist.remote";
	import type { List, Series } from "@sora/sdk";
	import { CheckIcon, PlusIcon, XIcon } from "phosphor-svelte";

	let {
		series,
	}: {
		series: Series;
	} = $props();

	const library = getLibrary();
	const query = getLists();
	const lists = $derived(library.lists);
	const holds = (list: List) => list.series_ids.includes(series.id);
	const saved = $derived(lists.some(holds));

	let open = $state(false);
	let naming = $state(false);
	let creating = $state(false);

	const start = () => {
		naming = query.current?.length === 0;
		open = true;
	};

	const cancel = () => {
		if (lists.length === 0) {
			open = false;

			return;
		}

		naming = false;
	};

	const added = (title: string, list: string, listed: boolean) => {
		if (listed) {
			return `${title} added to ${list}.`;
		}

		return `${title} added to ${list} and your watchlist.`;
	};

	const add = (list: List) => {
		const { id, title } = series;
		const listed = library.status.has(id);
		open = false;
		notice.current = null;

		return act(`Failed to add ${title} to ${list.name}.`, async () => {
			await commands.add({
				listId: list.id,
				seriesId: id,
			});
			notice.current = {
				message: added(title, list.name, listed),
				tone: "success",
			};
		});
	};

	const remove = (list: List) => {
		const { id, title } = series;
		open = false;
		notice.current = null;

		return act(`Failed to remove ${title} from ${list.name}.`, async () => {
			await commands.remove({
				listId: list.id,
				seriesId: id,
			});
			notice.current = {
				action: {
					label: "Undo",
					onclick: () => add(list),
				},
				message: `${title} removed from ${list.name}.`,
				tone: "success",
			};
		});
	};

	const create = async (name: string) => {
		const { id, title } = series;
		const listed = library.status.has(id);
		creating = true;
		notice.current = null;

		await act(`Failed to create ${name}.`, async () => {
			await commands.create({
				name,
				seriesId: id,
			});
			notice.current = {
				message: added(title, name, listed),
				tone: "success",
			};
		});

		creating = false;
		open = false;
	};
</script>

<Tooltip text="My List">
	{#snippet children(anchor)}
		<Button
			{...anchor}
			variant="icon"
			tone="accent"
			aria-label={saved ? "My List, added" : "My List"}
			aria-haspopup="dialog"
			aria-controls="add-to-list"
			aria-expanded={open}
			onclick={start}
		>
			{#if saved}
				<CheckIcon size="1.5rem" weight="bold" />
			{:else}
				<PlusIcon size="1.5rem" weight="bold" />
			{/if}
		</Button>
	{/snippet}
</Tooltip>

<Dialog bind:open id="add-to-list" title="Add to List">
	{#if naming}
		<NameForm
			action="Create List"
			label="Create New List"
			busy={creating}
			class={lists.length > 0 ? "mt-6 border-b border-border pb-6" : "mt-6 pb-6"}
			onsubmit={create}
			oncancel={cancel}
		/>
	{:else}
		<div class="mt-6 flex h-12 items-center justify-between border-b border-border px-4">
			<h3 class="text-sm text-subtle">Lists</h3>
			<Button variant="ghost" class="px-0 hover:bg-transparent" onclick={() => (naming = true)}>
				Create New List
			</Button>
		</div>
	{/if}

	{#if !query.current && query.error}
		<ul class="px-4 pt-2">
			<LoadFailed
				message="Your lists couldn’t be loaded."
				loading={query.loading}
				retry={() => query.refresh()}
			/>
		</ul>
	{/if}

	{#if lists.length > 0}
		<ul class="max-h-93 overflow-y-auto overscroll-contain pt-2">
			{#each lists as list (list.id)}
				{const held = $derived(holds(list))}
				<li>
					<Button
						variant="item"
						class="group min-h-14 gap-4 px-4 text-base font-bold text-foreground"
						aria-label={held ? `Remove from ${list.name}` : `Add to ${list.name}`}
						onclick={() => (held ? remove(list) : add(list))}
					>
						<span class="min-w-0 flex-1 truncate">{list.name}</span>
						{#if held}
							<CheckIcon size="1.4rem" weight="bold" class="group-hover:hidden" />
							<XIcon size="1.4rem" weight="bold" class="hidden text-muted group-hover:block" />
						{:else}
							<PlusIcon size="1.4rem" weight="bold" class="text-accent" />
						{/if}
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
</Dialog>
