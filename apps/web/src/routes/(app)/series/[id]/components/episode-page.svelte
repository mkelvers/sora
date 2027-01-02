<script lang="ts">
	import LoadFailed from "$lib/components/load-failed.svelte";
	import Skeleton from "$lib/components/snippets/skeleton.svelte";
	import { getEpisodes } from "$routes/(app)/series/[id]/series.remote";
	import type { Progress, Series } from "@sora/sdk";

	import Episode from "./episode.svelte";

	let {
		series,
		offset,
		limit,
		played,
		selected,
		onoptions,
	}: {
		series: Series;
		offset: number;
		limit: number;
		played: Map<number, Progress>;
		selected: number | null;
		onoptions: (episode: number) => void;
	} = $props();

	const episodes = $derived(
		getEpisodes({
			backdrop: series.backdrop_url,
			id: series.id,
			limit,
			offset,
		}),
	);

	$effect(() => {
		if (!episodes.current?.some((episode) => episode.audio === null)) {
			return;
		}

		const timer = setTimeout(() => episodes.refresh(), 3000);

		return () => clearTimeout(timer);
	});
</script>

{#if episodes.current}
	{#each episodes.current as episode (episode.number)}
		<Episode
			{series}
			{episode}
			progress={played.get(episode.number)}
			options={selected === episode.number}
			onoptions={() => onoptions(episode.number)}
		/>
	{/each}
{:else if episodes.error && !episodes.loading}
	<LoadFailed message="These episodes couldn’t be loaded." retry={() => episodes.refresh()} />
{:else}
	{#each { length: limit }, index (index)}
		<li class="grid grid-cols-[43%_minmax(0,1fr)] content-start gap-x-3 sm:block">
			<Skeleton class="row-span-3 aspect-video" />
			<Skeleton class="h-3 w-3/4 sm:mt-3" />
			<Skeleton class="mt-2 h-4 w-2/5" />
			<Skeleton class="mt-3 h-3 w-1/3" />
		</li>
	{/each}
{/if}
