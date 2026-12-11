<script lang="ts">
	import { filterLabels, filters, resetFilters } from "$routes/(app)/(catalog)/catalog.svelte";
	import CatalogControls from "$routes/(app)/(catalog)/components/catalog-controls.svelte";
	import CatalogReset from "$routes/(app)/(catalog)/components/catalog-reset.svelte";
	import Catalog from "$routes/(app)/(catalog)/components/catalog.svelte";
</script>

<svelte:head>
	<title>Most Popular Anime Shows and Movies - Sora</title>
</svelte:head>

<Catalog
	title="Most Popular Anime"
	empty={{
		title: "The spotlight's empty right now.",
		hint: filters.audio || filters.format ? "Try removing a filter." : "Check back later.",
	}}
	request={{
		kind: "popular",
		...filters,
	}}
>
	{#snippet summary()}
		<CatalogReset labels={filterLabels(filters)} onreset={resetFilters} />
	{/snippet}

	{#snippet controls()}
		<CatalogControls kind="popular" />
	{/snippet}
</Catalog>
