<script lang="ts">
	import { cn, tmdbImage, tmdbSrcset } from "$lib/utils";
	import { filterBy } from "$routes/(app)/(catalog)/browse/browse.svelte";
	import { categorySuggestions } from "$routes/(app)/(catalog)/categories/matches";
	import { getResults } from "$routes/(app)/search/search.remote";
	import { CaretRightIcon } from "phosphor-svelte";

	let {
		term,
		active,
	}: {
		term: string;
		active: string | undefined;
	} = $props();

	const search = $derived(
		getResults({
			page: 1,
			perPage: 6,
			q: term,
		}),
	);

	const { items: categories, incomplete, loading } = $derived(categorySuggestions(term));
	const found = $derived(await search);

	const busy = $derived($effect.pending() > 0);

	$effect(() => {
		if (!found.meta.preparing) {
			return;
		}

		const timer = setTimeout(() => search.refresh(), 3000);

		return () => clearTimeout(timer);
	});
</script>

<div class={cn("absolute inset-x-0 top-0 h-0.5 overflow-hidden", busy && "busy")} role="status">
	{#if busy}
		<span class="sr-only">Searching</span>
	{/if}
</div>

{#each categories as category (category.kind + category.name)}
	{@const id = "search-category-" + category.kind + "-" + encodeURIComponent(category.name)}
	<a
		{id}
		role="option"
		aria-selected={active === id}
		tabindex="-1"
		class="flex min-h-11 items-center justify-between gap-4 px-4 py-2 text-sm hover:bg-hover aria-selected:bg-hover"
		href="/browse"
		onclick={() => filterBy(category.preset)}
	>
		<span class="truncate font-medium">{category.name}</span>
		<span class="text-muted">{category.kind}</span>
	</a>
{/each}

{#if incomplete}<p role="status" class="px-4 py-2 text-sm text-muted">
		Some categories couldn't be loaded.
	</p>{/if}
{#each found.results as card (card.id)}
	{@const id = "search-title-" + card.id}
	<a
		{id}
		class="flex items-center gap-3.5 px-4 py-2 text-muted transition-colors hover:bg-hover aria-selected:bg-hover"
		role="option"
		aria-selected={active === id}
		tabindex="-1"
		href="/series/{card.id}"
	>
		<span class="aspect-2/3 w-10 flex-none overflow-hidden bg-surface">
			{#if card.poster_url}
				<img
					src={tmdbImage(card.poster_url, "w92")}
					srcset={tmdbSrcset(card.poster_url, {
						w92: 92,
						w185: 185,
					})}
					sizes="40px"
					alt="Poster for {card.title}"
					aria-hidden="true"
					decoding="async"
					class="size-full object-cover"
				/>
			{/if}
		</span>
		<span class="grid min-w-0 gap-0.75">
			<span class="truncate text-sm font-medium text-foreground">
				<span class="sr-only">Title</span>
				{card.title}
			</span>
			<span class="text-sm text-muted">{card.details}</span>
		</span>
	</a>
{:else}
	{#if !categories.length}
		<p class="px-4 py-5 text-sm text-muted">
			{#if found.meta.preparing || loading}
				Looking further for “{term}”…
			{:else}
				No titles or categories match “{term}”
			{/if}
		</p>
	{/if}
{/each}
{#if found.results.length || categories.length}
	<a
		id="search-all"
		class="mt-1 flex h-12 items-center justify-between gap-3.5 px-4 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground aria-selected:bg-hover aria-selected:text-foreground"
		role="option"
		aria-selected={active === "search-all"}
		tabindex="-1"
		href="/search?q={encodeURIComponent(term)}"
	>
		<span class="truncate">See all results for “{term}”</span>
		<CaretRightIcon size="1.1rem" />
	</a>
{/if}

<style>
	.busy::after {
		content: "";
		display: block;
		width: 40%;
		height: 100%;
		background: linear-gradient(90deg, transparent, rgb(255 255 255 / 0.8), transparent);
		animation: sweep 900ms ease-in-out infinite;
	}

	@keyframes sweep {
		from {
			translate: -100%;
		}
		to {
			translate: 250%;
		}
	}
</style>
