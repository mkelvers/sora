<script lang="ts">
	import LoadFailed from "$lib/components/load-failed.svelte";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import { getEpisodes, getTitleProgress } from "$routes/(app)/series/[id]/series.remote";
	import type { Episode as EpisodeData, FranchisePart } from "@sora/sdk";

	import Episode from "./episode.svelte";

	let {
		part,
		selected,
		onoptions,
	}: {
		part: FranchisePart;
		selected: number | null;
		onoptions: (episode: number, watched: boolean) => void;
	} = $props();

	const episodes = $derived(
		getEpisodes({
			backdrop: part.card.backdrop_url,
			id: part.series_id,
			limit: part.episode_count,
			offset: 0,
		}),
	);

	const played = $derived(
		new Map(
			(getTitleProgress(part.series_id).current?.episodes ?? []).map((entry) => [
				entry.episode,
				entry,
			]),
		),
	);

	const library = getLibrary();

	const label = (episode: EpisodeData) => {
		if (part.episode_count === 1) {
			return part.title;
		}

		const concealed = library.hideSpoilers && !played.get(episode.number)?.finished;

		if (episode.title && !concealed) {
			return episode.title;
		}

		return `${part.title} E${episode.number}`;
	};
</script>

{#if !episodes.current && episodes.error}
	<LoadFailed
		message="{part.title} couldn’t be loaded."
		loading={episodes.loading}
		retry={() => episodes.refresh()}
	/>
{/if}

{#each episodes.current ?? [] as episode (episode.number)}
	<Episode
		series={part.card}
		{episode}
		special={label(episode)}
		progress={played.get(episode.number)}
		options={selected === episode.number}
		onoptions={() => onoptions(episode.number, !!played.get(episode.number)?.finished)}
	/>
{/each}
