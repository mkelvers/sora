<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Image from "$lib/components/ui/image.svelte";
	import Star from "$lib/components/ui/star.svelte";
	import Tooltip from "$lib/components/ui/tooltip.svelte";
	import { audioLabel, episodes, tmdbImage, tmdbSrcset } from "$lib/utils";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import type { SeriesCard } from "@sora/sdk";
	import { BookmarkSimpleIcon, PlayIcon } from "phosphor-svelte";

	let {
		card,
		meta,
	}: {
		card: SeriesCard;
		meta?: string;
	} = $props();

	const id = $props.id();
	const library = getLibrary();
	const listed = $derived(library.status.has(card.id));
	const audio = $derived(audioLabel(card.audio));

	const play = $derived.by(() => {
		if (!card.episode_count) {
			return null;
		}

		const resume = library.resume.get(card.id);
		const episode = resume?.episode ?? 1;
		let verb = "Play";

		if (resume && resume.position_seconds > 0) {
			verb = "Resume";
		}

		let label = `${verb} E${episode}`;

		if (card.format === "MOVIE") {
			label = verb;
		}

		return {
			href: `/series/${card.id}/watch/${episode}`,
			label,
		};
	});
</script>

{#snippet poster(url: string)}
	<Image
		src={tmdbImage(url, "w500")}
		srcset={tmdbSrcset(url, {
			w342: 342,
			w500: 500,
			w780: 780,
		})}
		sizes="(min-width: 120rem) 14vw, (min-width: 96rem) 16vw, (min-width: 64rem) 20vw, (min-width: 48rem) 25vw, (min-width: 30em) 33vw, 50vw"
		alt="Poster for {card.title}"
		aria-hidden="true"
	/>
{/snippet}

<article class="group relative isolate min-w-0 text-foreground hover:z-10 has-focus-visible:z-10">
	<a
		href="/series/{card.id}"
		aria-labelledby="{id}-title"
		aria-describedby="{id}-listed {id}-meta {id}-audio {id}-score {id}-episodes"
		class="block transition-opacity duration-150 group-hover:opacity-0 group-has-focus-visible:opacity-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
	>
		<div class="relative aspect-2/3 overflow-hidden bg-surface">
			{#if card.poster_url}
				{@render poster(card.poster_url)}
			{:else}
				<span class="grid size-full items-end p-4 text-sm text-subtle" aria-hidden="true">
					{card.title}
				</span>
			{/if}
			{#if listed}
				<span
					data-listed
					class="absolute top-0 right-0 isolate size-10 text-accent after:absolute after:inset-0 after:-z-10 after:bg-black/80 after:[clip-path:polygon(0_0,100%_0,100%_100%)]"
				>
					<BookmarkSimpleIcon
						class="absolute top-0.5 right-1"
						size="1rem"
						weight="fill"
						aria-hidden="true"
					/>
					<span id="{id}-listed" class="sr-only">On your Watchlist</span>
				</span>
			{/if}
		</div>
		<h3 id="{id}-title" class="mt-3 line-clamp-2 text-sm leading-snug font-bold">
			{card.title}
		</h3>
		{#if meta}
			<p id="{id}-meta" class="mt-1.5 text-sm text-subtle">{meta}</p>
		{/if}
		{#if audio}
			<p id="{id}-audio" class="mt-1.5 text-sm text-subtle">{audio}</p>
		{/if}
	</a>

	{#if card.poster_url}
		<div
			class="pointer-events-none absolute -inset-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-focus-visible:opacity-100"
			aria-hidden="true"
		>
			{@render poster(card.poster_url)}
		</div>
	{/if}

	<div
		class="pointer-events-none absolute -inset-2 flex flex-col bg-surface/95 p-4 pt-6 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-focus-visible:opacity-100"
	>
		<div class="min-h-0 flex-1 overflow-hidden mask-b-from-80%" aria-hidden="true">
			<h3 class="line-clamp-2 text-sm leading-snug font-semibold">{card.title}</h3>
			{#if card.score !== null}
				<p id="{id}-score" class="mt-3 flex items-center gap-1 text-sm text-muted">
					<span class="sr-only">Score</span>
					{(card.score / 10).toFixed(1)}
					<Star filled />
				</p>
			{/if}
			<p id="{id}-episodes" class="mt-3 flex flex-col gap-0.5 text-xs font-semibold text-muted">
				{#if card.format === "MOVIE"}
					Movie
				{:else if card.episode_count > 0}
					{episodes(card.episode_count)}
				{/if}
			</p>
			{#if card.overview}
				<p class="mt-3 line-clamp-6 text-xs leading-relaxed text-muted">{card.overview}</p>
			{/if}
		</div>

		<div
			class="mt-auto flex items-center gap-2 pt-3 group-hover:pointer-events-auto group-has-focus-visible:pointer-events-auto"
		>
			{#if play}
				<Tooltip text={play.label}>
					{#snippet children(trigger)}
						<Button
							{...trigger}
							href={play.href}
							variant="icon"
							tone="accent"
							size="sm"
							aria-label={play.label}
						>
							<PlayIcon size="1.55rem" weight="bold" />
						</Button>
					{/snippet}
				</Tooltip>
			{/if}

			<Tooltip text={listed ? "Remove from Watchlist" : "Add to Watchlist"}>
				{#snippet children(trigger)}
					<Button
						{...trigger}
						variant="icon"
						tone="accent"
						size="sm"
						aria-label={listed ? "Remove from Watchlist" : "Add to Watchlist"}
						aria-pressed={listed}
						onclick={() => library.toggle(card)}
					>
						<BookmarkSimpleIcon size="1.55rem" weight={listed ? "fill" : "bold"} />
					</Button>
				{/snippet}
			</Tooltip>
		</div>
	</div>
</article>
