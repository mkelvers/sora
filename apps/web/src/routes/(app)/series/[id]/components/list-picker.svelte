<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Dialog from "$lib/components/ui/dialog.svelte";
	import Input from "$lib/components/ui/input.svelte";
	import Tooltip from "$lib/components/ui/tooltip.svelte";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import * as commands from "$routes/(app)/watchlist/lists.remote";
	import type { List, Series } from "@sora/sdk";
	import { attempt } from "@sora/shared";
	import { CheckIcon, PlusIcon, XIcon } from "phosphor-svelte";

	import { notice } from "../series.svelte";

	let {
		series,
	}: {
		series: Series;
	} = $props();

	const library = getLibrary();
	const lists = $derived(library.lists);
	const holds = (list: List) => list.series_ids.includes(series.id);
	const saved = $derived(lists.some(holds));

	let open = $state(false);
	let naming = $state(false);
	let name = $state("");
	let problem = $state("");
	let creating = $state(false);

	const start = () => {
		naming = lists.length === 0;
		name = "";
		problem = "";
		open = true;
	};

	const cancel = () => {
		if (lists.length === 0) {
			open = false;

			return;
		}

		naming = false;
		name = "";
		problem = "";
	};

	const added = (title: string, list: string, listed: boolean) => {
		if (listed) {
			return `${title} added to ${list}.`;
		}

		return `${title} added to ${list} and your Watchlist.`;
	};

	const add = async (list: List) => {
		const { id, title } = series;
		const listed = library.status.has(id);
		open = false;
		notice.current = null;

		const { error } = await attempt(
			commands.add({
				listId: list.id,
				seriesId: id,
			}),
		);

		if (error) {
			notice.current = {
				message: `Couldn't add ${title} to ${list.name}. Try again.`,
				tone: "error",
			};

			return;
		}

		notice.current = {
			message: added(title, list.name, listed),
			tone: "success",
		};
	};

	const remove = async (list: List) => {
		const { id, title } = series;
		open = false;
		notice.current = null;

		const { error } = await attempt(
			commands.remove({
				listId: list.id,
				seriesId: id,
			}),
		);

		if (error) {
			notice.current = {
				message: `Couldn't remove ${title} from ${list.name}. Try again.`,
				tone: "error",
			};

			return;
		}

		notice.current = {
			action: {
				label: "Undo",
				onclick: () => add(list),
			},
			message: `${title} removed from ${list.name}.`,
			tone: "success",
		};
	};

	const create = async (event: SubmitEvent) => {
		event.preventDefault();
		const { id, title } = series;
		const listed = library.status.has(id);
		const chosen = name.trim();

		if (!chosen) {
			problem = "Give your list a name.";

			return;
		}

		if (lists.some((list) => list.name.toLowerCase() === chosen.toLowerCase())) {
			problem = `You already have a list called ${chosen}.`;

			return;
		}

		problem = "";
		creating = true;
		notice.current = null;

		const { error } = await attempt(
			commands.create({
				name: chosen,
				seriesId: id,
			}),
		);

		creating = false;
		open = false;

		if (error) {
			notice.current = {
				message: `Couldn't create ${chosen}. Try again.`,
				tone: "error",
			};

			return;
		}

		notice.current = {
			message: added(title, chosen, listed),
			tone: "success",
		};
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
		<form
			class={["mt-6 px-4 pb-6", lists.length > 0 && "border-b border-border"]}
			novalidate
			onsubmit={create}
		>
			<label for="list-name" class="block text-sm text-muted">Create New List</label>
			<Input
				id="list-name"
				name="name"
				class="mt-1 border-0 border-b px-0 sm:text-base"
				maxlength={40}
				autocomplete="off"
				autofocus
				{@attach (node: HTMLInputElement) => node.focus()}
				bind:value={name}
				aria-describedby={problem ? "list-name-error" : undefined}
				aria-invalid={problem ? "true" : undefined}
			/>
			{#if problem}
				<p id="list-name-error" class="mt-2 text-sm text-danger" role="alert">{problem}</p>
			{/if}
			<div class="mt-6 flex gap-2 sm:gap-3">
				<Button type="submit" variant="primary" class="min-w-0 flex-1" loading={creating}>
					Create List
				</Button>
				<Button variant="secondary" class="min-w-0 flex-1" onclick={cancel}>Cancel</Button>
			</div>
		</form>
	{:else}
		<div class="mt-6 flex h-12 items-center justify-between border-b border-border px-4">
			<h3 class="text-sm text-subtle">Lists</h3>
			<Button variant="ghost" class="px-0 hover:bg-transparent" onclick={() => (naming = true)}>
				Create New List
			</Button>
		</div>
	{/if}

	{#if lists.length > 0}
		<ul class="max-h-93 overflow-y-auto overscroll-contain pt-2">
			{#each lists as list (list.id)}
				{@const held = holds(list)}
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
