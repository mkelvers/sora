<script lang="ts">
	import { filterLabels, filters, resetFilters } from "$routes/(app)/(catalog)/catalog.svelte";
	import CatalogControls from "$routes/(app)/(catalog)/components/catalog-controls.svelte";
	import CatalogReset from "$routes/(app)/(catalog)/components/catalog-reset.svelte";
	import Catalog from "$routes/(app)/(catalog)/components/catalog.svelte";
</script>

<svelte:head>
	<title>Latest Anime Shows and Movies - Sora</title>
</svelte:head>

<Catalog
	title="Newly Added Anime"
	empty={{
		title:
			filters.audio || filters.format
				? "No releases match these filters."
				: "Nothing fresh in the last 30 days.",
		hint:
			filters.audio || filters.format
				? "Try removing a filter."
				: "New arrivals land here the moment they're added.",
	}}
	request={{
		kind: "new",
		...filters,
	}}
>
	{#snippet summary()}
		<CatalogReset labels={filterLabels(filters)} onreset={resetFilters} />
	{/snippet}

	{#snippet controls()}
		<CatalogControls kind="new" />
	{/snippet}
</Catalog>
