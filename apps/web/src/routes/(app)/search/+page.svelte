<script lang="ts">
	import { page } from "$app/state";
	import EmptyState from "$lib/components/empty-state.svelte";
	import Skeleton from "$lib/components/snippets/skeleton.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import { mascots } from "$lib/mascots";
	import { filterBy } from "$routes/(app)/(catalog)/browse/browse.svelte";
	import { categorySuggestions } from "$routes/(app)/(catalog)/categories/matches";

	import { searchTerm } from "../components/search-edit";
	import Results from "./components/results.svelte";

	const q = $derived(searchTerm(page.url.searchParams.get("q")));

	let count = $derived.by(() => {
		if (q) {
			return 1;
		}

		return 0;
	});

	const { items: categories, incomplete } = $derived(categorySuggestions(q));
</script>

<svelte:head>
	<title>{q ? `Search Results for ${q}` : "Search Anime"} - Sora</title>
</svelte:head>

<div class="page overflow-x-clip">
	{#if q}
		<section class="mx-auto w-full max-w-264" aria-labelledby="search-title">
			<div class="mb-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<h1 id="search-title" class="min-w-0 text-2xl font-bold wrap-anywhere">
					Search Results for “{q}”
				</h1>
				{#if incomplete}<p class="text-sm text-muted" role="status">
						Some categories couldn't be loaded.
					</p>{/if}
				{#if categories.length}
					<nav aria-label="Matching categories" class="flex w-full flex-wrap gap-x-6">
						{#each categories as category (category.kind + category.name)}
							<Button
								variant="text"
								class="max-w-full min-w-0 px-0 text-sm"
								href="/browse"
								onclick={() => filterBy(category.preset)}
							>
								<span class="font-normal text-muted">{category.kind}</span>
								<span class="truncate">{category.name}</span>
							</Button>
						{/each}
					</nav>
				{/if}
			</div>

			<ul
				class="grid grid-cols-2 items-start gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 lg:gap-x-7.5 lg:gap-y-12 xl:grid-cols-6"
			>
				{#each { length: count }, index (index)}
					<svelte:boundary>
						<Results
							hasCategories={categories.length > 0}
							{q}
							page={index + 1}
							last={index + 1 === count}
							onmore={() => (count += 1)}
						/>

						{#snippet pending()}
							{#each { length: 12 }, index (index)}
								<li>
									<Skeleton class="aspect-2/3" />
									<Skeleton class="mt-3 h-4 w-4/5" />
								</li>
							{/each}
						{/snippet}

						{#snippet failed(_, reset)}
							<li class="col-span-full flex items-center gap-4 text-muted">
								<p>These results couldn’t be loaded.</p>
								<Button variant="ghost" onclick={reset}>Try Again</Button>
							</li>
						{/snippet}
					</svelte:boundary>
				{/each}
			</ul>
		</section>
	{:else}
		<h1 class="sr-only">Search</h1>
		<div class="grid min-h-full flex-1 place-items-center">
			<EmptyState
				class="w-full max-w-7xl sm:px-12 sm:py-22"
				mascot={mascots.search}
				title="Find something to watch."
				hint="Search by title, genre, tag or studio."
			>
				<Button variant="primary" href="/categories">Explore categories</Button>
			</EmptyState>
		</div>
	{/if}
</div>
