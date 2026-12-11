<script lang="ts">
	import { navigating } from "$app/state";
	import EmptyState from "$lib/components/empty-state.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import { mascots } from "$lib/mascots";
	import { onVisible } from "$lib/utils";
	import Poster from "$routes/(app)/components/poster.svelte";
	import { getResults } from "$routes/(app)/search/search.remote";

	let {
		hasCategories,
		q,
		page,
		last,
		onmore,
	}: {
		hasCategories: boolean;
		q: string;
		page: number;
		last: boolean;
		onmore: () => void;
	} = $props();

	const search = $derived(
		getResults({
			page,
			perPage: 24,
			q,
		}),
	);

	const found = $derived(await search);
	const stale = $derived(navigating.to?.url.pathname === "/search");

	$effect(() => {
		if (!found.meta.preparing) {
			return;
		}

		const timer = setTimeout(() => search.refresh(), 1000);

		return () => clearTimeout(timer);
	});
</script>

{#each found.results as card (card.id)}
	<li class={["transition-opacity", stale && "opacity-50"]}>
		<Poster {card} />
	</li>
{:else}
	{#if page === 1}
		<li class={["col-span-full grid place-items-center", stale && "opacity-50"]}>
			{#if found.meta.preparing}
				<EmptyState
					class="w-full max-w-7xl sm:px-12 sm:py-22"
					mascot={mascots.preparing}
					title="Looking further for “{q}”."
					hint="Some matching titles are still being prepared, they'll show up here as soon as they're done."
				/>
			{:else if hasCategories}
				<p class="py-6 text-muted">
					No titles match “{q}”. Choose a category above to browse its anime.
				</p>
			{:else}
				<EmptyState
					class="w-full max-w-7xl sm:px-12 sm:py-22"
					mascot={mascots.emptySearch}
					title="We couldn't find anything for “{q}”."
					hint="Maybe it goes by its English or Japanese title?"
				>
					<Button variant="primary" href="/categories">Explore categories</Button>
				</EmptyState>
			{/if}
		</li>
	{/if}
{/each}

{#if last && found.meta.has_next_page}
	<li class="col-span-full h-px" aria-hidden="true" {@attach onVisible(onmore, "800px 0px")}></li>
{/if}
