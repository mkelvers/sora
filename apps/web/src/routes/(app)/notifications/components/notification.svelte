<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Image from "$lib/components/ui/image.svelte";
	import Tooltip from "$lib/components/ui/tooltip.svelte";
	import { tmdbImage, tmdbSrcset } from "$lib/utils";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import { act } from "$routes/(app)/notice.svelte";
	import { dismiss, markRead } from "$routes/(app)/notifications/notifications.remote";
	import type { Notification } from "@sora/sdk";
	import { BellSimpleIcon, CheckIcon, InfoIcon, PlayIcon, TrashIcon } from "phosphor-svelte";

	let {
		item,
		unread,
	}: {
		item: Notification;
		unread: boolean;
	} = $props();

	const id = $props.id();
	const library = getLibrary();

	const time = $derived(
		new Date(item.released_at).toLocaleTimeString("en-US", {
			hour: "2-digit",
			hourCycle: "h23",
			minute: "2-digit",
		}),
	);

	const artwork = $derived.by(() => {
		if (item.kind === "episodes" || item.kind === "dub") {
			return item.still_url ?? item.series.backdrop_url;
		}

		return item.series.backdrop_url ?? item.still_url;
	});

	const play = $derived.by(() => {
		const episode = item.first_episode;
		const next = library.resume.get(item.series.id)?.episode ?? 1;

		if (episode !== next) {
			return null;
		}

		let label = `Play E${episode}`;

		if (item.series.format === "MOVIE") {
			label = "Play";
		}

		return {
			href: `/series/${item.series.id}/watch/${episode}`,
			label,
		};
	});

	let row: HTMLElement;

	const leave = async (failed: string, work: () => Promise<void>) => {
		const keyboard = row.querySelector("button:focus-visible");
		const links = [...document.querySelectorAll<HTMLElement>("[data-notification]")];
		const index = links.findIndex((link) => row.contains(link));
		const neighbour = links[index + 1] ?? links[index - 1];
		const tab = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
		const done = await act(failed, work);

		if (done && keyboard) {
			(neighbour ?? tab)?.focus();
		}
	};

	const read = () => {
		const { id: notification } = item;

		return leave("Failed to mark the notification as read.", () => markRead([notification]));
	};

	const remove = () => {
		const { id: notification } = item;

		return leave("Failed to delete the notification.", () => dismiss(notification));
	};
</script>

<article
	bind:this={row}
	class="group relative transition-colors focus-within:bg-hover hover:bg-hover"
	aria-labelledby="{id}-title"
>
	<a
		href={play?.href ?? `/series/${item.series.id}`}
		data-notification
		aria-labelledby="{id}-title"
		aria-describedby="{id}-message {id}-time {id}-action"
		class="grid grid-cols-[40%_minmax(0,1fr)] gap-x-3 p-2 focus-visible:outline-2 focus-visible:outline-accent sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center sm:gap-x-5 sm:pr-28 lg:grid-cols-[10rem_minmax(0,1fr)_auto]"
	>
		<div class="flex aspect-video w-full justify-center self-start overflow-hidden bg-raised">
			{#if artwork}
				<Image
					src={tmdbImage(artwork, "w780")}
					srcset={tmdbSrcset(artwork, {
						w300: 300,
						w500: 500,
						w780: 780,
					})}
					sizes="(min-width: 40rem) 10rem, 40vw"
					alt="Scene from {item.series.title}"
					aria-hidden="true"
				/>
			{:else if item.series.poster_url}
				<div class="aspect-2/3 h-full">
					<Image
						src={tmdbImage(item.series.poster_url, "w342")}
						srcset={tmdbSrcset(item.series.poster_url, {
							w154: 154,
							w342: 342,
						})}
						sizes="(min-width: 40rem) 4rem, 15vw"
						alt="Poster for {item.series.title}"
						aria-hidden="true"
					/>
				</div>
			{:else}
				<BellSimpleIcon size="1.75rem" class="self-center text-subtle" aria-hidden="true" />
			{/if}
		</div>

		<div class="flex min-w-0 flex-col">
			<h3
				id="{id}-title"
				class="line-clamp-2 text-sm leading-snug font-semibold sm:text-base sm:leading-snug"
			>
				{item.series.title}
			</h3>
			<p id="{id}-message" class="mt-1 text-sm text-muted">{item.message}</p>
			<time
				id="{id}-time"
				datetime={item.released_at}
				class="mt-auto flex min-h-11 items-center text-sm text-subtle tabular-nums sm:mt-1 sm:min-h-0"
			>
				{time}
			</time>
		</div>

		<span
			id="{id}-action"
			class="flex items-center gap-2 text-sm font-bold text-accent uppercase group-focus-within:opacity-100 group-hover:opacity-100 max-lg:hidden pointer-fine:not-any-pointer-coarse:opacity-0"
		>
			{#if play}
				<PlayIcon size="1.25rem" weight="bold" aria-hidden="true" />
				{play.label}
			{:else}
				<InfoIcon size="1.25rem" weight="bold" aria-hidden="true" />
				View Series
			{/if}
		</span>
	</a>

	<div
		class="absolute right-0 bottom-2 flex items-center sm:top-1/2 sm:right-2 sm:bottom-auto sm:-translate-y-1/2"
	>
		{#if unread}
			<Tooltip text="Mark as Read">
				{#snippet children(trigger)}
					<Button
						{...trigger}
						variant="icon"
						class="group-focus-within:opacity-100 group-hover:opacity-100 pointer-fine:not-any-pointer-coarse:opacity-0"
						aria-label="Mark notification about {item.series.title} as read"
						onclick={read}
					>
						<CheckIcon size="1.125rem" />
					</Button>
				{/snippet}
			</Tooltip>
		{/if}

		<Tooltip text="Delete">
			{#snippet children(trigger)}
				<Button
					{...trigger}
					variant="icon"
					tone="danger"
					class="group-focus-within:opacity-100 group-hover:opacity-100 pointer-fine:not-any-pointer-coarse:opacity-0"
					aria-label="Delete notification about {item.series.title}"
					onclick={remove}
				>
					<TrashIcon size="1.125rem" />
				</Button>
			{/snippet}
		</Tooltip>
	</div>
</article>
