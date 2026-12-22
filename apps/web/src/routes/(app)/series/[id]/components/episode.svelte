<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Dropdown from "$lib/components/ui/dropdown.svelte";
	import Image from "$lib/components/ui/image.svelte";
	import { audioLabel, cn, tmdbImage, tmdbSrcset } from "$lib/utils";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import { act } from "$routes/(app)/notice.svelte";
	import { markEpisode } from "$routes/(app)/series/[id]/series.remote";
	import type { Episode, Progress, SeriesCard } from "@sora/sdk";
	import { CalendarBlankIcon, DotsThreeVerticalIcon, PlayIcon } from "phosphor-svelte";

	let {
		series,
		episode,
		special,
		progress,
		options,
		onoptions,
	}: {
		series: SeriesCard;
		episode: Episode;
		special?: string;
		progress?: Progress;
		options: boolean;
		onoptions: () => void;
	} = $props();

	const duration = (minutes: number) => {
		const total = Math.round(minutes);
		const hours = Math.floor(total / 60);
		const rest = total % 60;

		if (hours === 0) {
			return `${rest}m`;
		}

		if (rest === 0) {
			return `${hours}h`;
		}

		return `${hours}h ${rest}m`;
	};

	const id = $props.id();
	const library = getLibrary();
	const movie = $derived(series.format === "MOVIE");
	const watched = $derived(!!progress?.finished);

	const started = $derived.by(() => {
		const begun = !watched && (progress?.position_seconds ?? 0) > 0;

		if (progress && begun) {
			return progress;
		}

		return null;
	});

	const concealed = $derived(library.hideSpoilers && !watched && !started && !movie);

	const played = $derived.by(() => {
		if (started) {
			return started.position_seconds / started.duration_seconds;
		}

		return 0;
	});

	const playable = $derived(episode.audio?.length !== 0);

	const heading = $derived.by(() => {
		if (special) {
			return special;
		}

		if (movie) {
			return episode.title ?? series.title;
		}

		if (episode.title && !concealed) {
			return `E${episode.number} – ${episode.title}`;
		}

		return `E${episode.number}`;
	});

	const badge = $derived.by(() => {
		if (watched) {
			return "Watched";
		}

		if (started) {
			return `${duration(Math.max(1, (started.duration_seconds - started.position_seconds) / 60))} left`;
		}

		return episode.runtime_minutes && duration(episode.runtime_minutes);
	});

	const action = $derived.by(() => {
		let verb = "Play";

		if (started) {
			verb = "Resume";
		}

		if (watched) {
			verb = "Watch again";
		}

		if (movie || special) {
			return verb;
		}

		return `${verb} E${episode.number}`;
	});

	const released = $derived(episode.aired_at ?? episode.air_date);

	const image = $derived.by(() => {
		if (concealed) {
			return null;
		}

		return episode.still_url ?? series.backdrop_url;
	});

	const mark = () => {
		const { id: seriesId, title } = series;
		const { number } = episode;
		const next = !watched;
		let name = special ?? `Episode ${number}`;

		if (movie && !special) {
			name = title;
		}

		let as = "watched";

		if (!next) {
			as = "unwatched";
		}

		return act(`Failed to mark ${name} as ${as}.`, () =>
			markEpisode({
				episode: number,
				seriesId,
				watched: next,
			}),
		);
	};
</script>

<li class="group relative isolate flex min-w-0 flex-col self-start focus-within:z-10 hover:z-10">
	<svelte:element
		this={playable ? "a" : "div"}
		href={playable ? `/series/${series.id}/watch/${episode.number}` : undefined}
		aria-labelledby={playable ? `${id}-title` : undefined}
		aria-describedby={playable ? `${id}-filler ${id}-badge ${id}-audio` : undefined}
		class="flex min-w-0 flex-1 flex-col focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none"
	>
		<div
			class="grid flex-1 grid-cols-[43%_minmax(0,1fr)] content-start gap-x-3 transition-opacity duration-150 sm:flex sm:flex-col sm:group-hover:opacity-0 sm:group-has-focus-visible:opacity-0"
		>
			<div class="relative row-span-3 aspect-video w-full self-start overflow-hidden bg-surface">
				{#if image}
					<Image
						src={tmdbImage(image, "w780")}
						srcset={tmdbSrcset(image, {
							w500: 500,
							w780: 780,
						})}
						sizes="(min-width: 120rem) 14vw, (min-width: 96rem) 16vw, (min-width: 90rem) 20vw, (min-width: 64rem) 25vw, (min-width: 48rem) 33vw, (min-width: 40rem) 50vw, 40vw"
						alt="Still from episode {episode.number} of {series.title}"
						aria-hidden="true"
						class={cn("brightness-75", watched && "opacity-60")}
					/>
				{/if}
				{#if episode.filler}
					<span
						class="absolute top-0 right-0 size-7 after:absolute after:inset-0 after:bg-yellow-400 after:[clip-path:polygon(0_0,100%_0,100%_100%)]"
					>
						<span id="{id}-filler" class="sr-only">Filler Episode</span>
					</span>
				{/if}
				{#if badge}
					<span
						id="{id}-badge"
						class="absolute right-2 bottom-2 bg-black/75 px-1.25 py-0.75 text-sm font-bold text-white"
					>
						{badge}
					</span>
				{/if}
				{#if started}
					<progress
						class="absolute inset-x-0 bottom-0 z-10 block h-1 w-full appearance-none bg-black/60 [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-black/60 [&::-webkit-progress-value]:bg-accent"
						value={played}
						aria-label="{Math.round(played * 100)}% watched"
					>
						{Math.round(played * 100)}%
					</progress>
				{/if}
			</div>

			<h3
				id="{id}-title"
				class="pr-8 text-sm leading-snug font-bold text-foreground sm:mt-3 lg:text-base"
			>
				{heading}
			</h3>
			<p id="{id}-audio" class="mt-1 pr-8 text-sm text-subtle sm:mt-3.5">
				{audioLabel(episode.audio)}
			</p>
		</div>

		<div
			aria-hidden="true"
			class="pointer-events-none absolute -inset-2 z-10 flex flex-col bg-surface px-4 pt-6 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-focus-visible:opacity-100 max-sm:hidden"
		>
			<p class="text-sm leading-snug font-semibold text-foreground">{heading}</p>
			{#if released}
				<p class="mt-1 flex items-center gap-1.5 text-sm text-muted">
					<CalendarBlankIcon size="1rem" />
					<time datetime={released}>
						{new Date(released).toLocaleDateString("en-US", {
							month: "short",
							day: "numeric",
							year: "numeric",
							timeZone: episode.aired_at ? undefined : "UTC",
						})}
					</time>
				</p>
			{/if}
			{#if episode.overview && !concealed}
				<p class="mt-2 line-clamp-5 text-sm leading-snug text-foreground">
					{episode.overview}
				</p>
			{/if}
			{#if playable}
				<span
					class="mt-auto flex h-10 shrink-0 items-center gap-2 text-sm font-bold text-accent uppercase"
				>
					<PlayIcon size="1.25rem" weight="bold" />
					{action}
				</span>
			{/if}
		</div>
	</svelte:element>

	<Button
		variant="icon"
		class="absolute -right-2 -bottom-3 z-20 sm:hidden"
		aria-label="{special ?? `Episode ${episode.number}`} options"
		aria-haspopup="dialog"
		aria-controls="episode-options"
		aria-expanded={options}
		onclick={onoptions}
	>
		<DotsThreeVerticalIcon size="1.5rem" weight="bold" />
	</Button>

	<div class="absolute -right-2 -bottom-3 z-20 max-sm:hidden">
		<Dropdown variant="icon" label="Episode options" class="w-48">
			{#snippet trigger()}
				<DotsThreeVerticalIcon size="1.5rem" weight="bold" />
			{/snippet}
			{#snippet children()}
				<div role="menu" aria-label="Episode options">
					<Button role="menuitem" variant="item" onclick={mark}>
						Mark as {watched ? "Unwatched" : "Watched"}
					</Button>
				</div>
			{/snippet}
		</Dropdown>
	</div>
</li>
