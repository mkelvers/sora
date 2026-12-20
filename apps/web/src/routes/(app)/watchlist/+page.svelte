<script lang="ts">
	import { page } from "$app/state";
	import EmptyState from "$lib/components/empty-state.svelte";
	import Skeleton from "$lib/components/snippets/skeleton.svelte";
	import StatusBanner from "$lib/components/status-banner.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Sheet from "$lib/components/ui/sheet.svelte";
	import Tabs from "$lib/components/ui/tabs.svelte";
	import { mascots } from "$lib/mascots";
	import Poster from "$routes/(app)/components/poster.svelte";
	import { getLibrary, statuses } from "$routes/(app)/library.svelte";
	import type { WatchlistStatus } from "@sora/sdk";
	import { CaretDownIcon, CaretLeftIcon } from "phosphor-svelte";

	import Lists from "./components/lists.svelte";
	import Manage from "./components/manage.svelte";
	import WatchlistSort, { sorts } from "./components/watchlist-sort.svelte";
	import { getEntries } from "./watchlist.remote";

	const watchlist = getEntries();
	const library = getLibrary();

	const list = $derived(
		library.lists.find((candidate) => candidate.id === page.url.searchParams.get("list")),
	);

	let status = $state<WatchlistStatus | "all">("all");
	let sort = $state(sorts[0]);
	let statusSheet = $state(false);
	let sortSheet = $state(false);
	let failure = $state("");

	const options = [
		{
			empty: {
				hint: "Everything you dropped is under Dropped.",
				title: "Nothing left to watch here.",
			},
			label: "All",
			value: "all",
		},
		...statuses,
	] as const;

	const selected = $derived(options.find((option) => option.value === status));

	const matching = $derived(
		(watchlist.current ?? [])
			.filter((entry) => !list || list.series_ids.includes(entry.series.id))
			.filter((entry) => {
				if (status === "all") {
					return entry.status !== "dropped";
				}

				return entry.status === status;
			})
			.toSorted(sort.compare),
	);
</script>

<svelte:head>
	<title>{list?.name ?? "Watchlist"} - Sora</title>
</svelte:head>

<StatusBanner message={failure} tone="error" ondismiss={() => (failure = "")} />

<div class="page">
	<div class="mx-auto max-w-7xl">
		<div class="-mt-1.5 mb-6.5 flex min-h-11 items-center gap-1">
			{#if list}
				<Button variant="icon" href="/watchlist" class="-ml-3" aria-label="Back to Watchlist">
					<CaretLeftIcon size="1.5rem" weight="bold" />
				</Button>
			{/if}
			<h1 class="min-w-0 text-2xl font-bold wrap-anywhere">{list?.name ?? "Watchlist"}</h1>
			{#if list}
				<Manage {list} onfail={(message) => (failure = message)} />
			{/if}
			<div class="ml-auto">
				<Lists
					selected={list}
					oncreate={() => (status = "all")}
					onfail={(message) => (failure = message)}
				/>
			</div>
		</div>

		{#if watchlist.current?.length === 0}
			<EmptyState
				mascot={mascots.emptyWatchlist}
				title="Your Watchlist is looking a little empty."
				hint="Let's fill it up with something to watch."
			/>
		{:else}
			<div class="flex items-center justify-between border-b border-border sm:hidden">
				<Button
					variant="text"
					class="font-normal"
					aria-label="Filter Watchlist, {selected?.label} selected"
					aria-haspopup="dialog"
					aria-controls="watchlist-status"
					onclick={() => (statusSheet = true)}
				>
					<CaretDownIcon size="0.875rem" weight="fill" />
					{selected?.label}
				</Button>
				<Button
					variant="text"
					class="font-normal"
					aria-label="Sort Watchlist, {sort.label} selected"
					aria-haspopup="dialog"
					aria-controls="watchlist-sort"
					onclick={() => (sortSheet = true)}
				>
					<CaretDownIcon size="0.875rem" weight="fill" />
					{sort.label}
				</Button>
			</div>

			<Tabs items={options} bind:value={status} label="Statuses" class="max-sm:hidden">
				{#snippet actions()}
					<div class="ml-auto">
						<WatchlistSort bind:sort />
					</div>
				{/snippet}

				{#snippet children(current)}
					{@const empty = options.find((option) => option.value === current)?.empty}
					{#if list?.series_ids.length === 0}
						<div class="pt-6 pb-10">
							<EmptyState
								mascot={mascots.emptyWatchlist}
								title="{list.name} is empty."
								hint="Add titles to it from their own page."
							/>
						</div>
					{:else if empty && watchlist.current && matching.length === 0}
						<div class="pt-6 pb-10">
							<EmptyState mascot={mascots.emptySearch} title={empty.title} hint={empty.hint} />
						</div>
					{:else}
						<ul
							class="grid grid-cols-2 items-start gap-x-3 gap-y-8 pt-6 pb-10 **:data-listed:hidden sm:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 lg:gap-x-7.5 lg:gap-y-12 xl:grid-cols-6"
						>
							{#if watchlist.current}
								{#each matching as entry (entry.series.id)}
									{@const label = statuses.find((option) => option.value === entry.status)?.label}
									<li class="[&_a>h3]:line-clamp-none [&_h3]:min-h-0">
										<Poster
											card={entry.series}
											meta={list && status === "all" ? label : undefined}
										/>
									</li>
								{/each}
							{:else}
								{#each { length: 12 }, index (index)}
									<li>
										<Skeleton class="aspect-2/3" />
										<Skeleton class="mt-3 h-4 w-4/5" />
									</li>
								{/each}
							{/if}
						</ul>
					{/if}
				{/snippet}
			</Tabs>
		{/if}
	</div>
</div>

<Sheet bind:open={statusSheet} id="watchlist-status" title="Status">
	{#each options as option (option.value)}
		<Button
			variant="item"
			aria-current={option.value === status ? "true" : undefined}
			onclick={() => {
				statusSheet = false;
				status = option.value;
			}}
		>
			{option.label}
		</Button>
	{/each}
</Sheet>

<Sheet bind:open={sortSheet} id="watchlist-sort" title="Sort By">
	{#each sorts as option (option.label)}
		<Button
			variant="item"
			aria-current={option === sort ? "true" : undefined}
			onclick={() => {
				sortSheet = false;
				sort = option;
			}}
		>
			{option.label}
		</Button>
	{/each}
</Sheet>
