<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Image from "$lib/components/ui/image.svelte";
	import Tooltip from "$lib/components/ui/tooltip.svelte";
	import { cn, tmdbImage, tmdbSrcset } from "$lib/utils";
	import { act } from "$routes/(app)/notice.svelte";
	import { dismiss, markRead } from "$routes/(app)/notifications/notifications.remote";
	import type { Notification } from "@sora/sdk";
	import { BellSimpleIcon, CaretRightIcon, CheckIcon, ClockIcon, TrashIcon } from "phosphor-svelte";

	let {
		item,
		unread,
	}: {
		item: Notification;
		unread: boolean;
	} = $props();

	const releasedAt = $derived.by(() => {
		let verb = "Released";

		if (item.kind === "announced") {
			verb = "Announced";
		}

		const released = new Date(item.released_at);

		const time = new Intl.DateTimeFormat(undefined, {
			hour: "2-digit",
			hourCycle: "h23",
			minute: "2-digit",
		}).format(released);

		if (released.toDateString() === new Date().toDateString()) {
			return `${verb} at ${time}`;
		}

		const date = new Intl.DateTimeFormat(undefined, {
			dateStyle: "medium",
		}).format(released);

		return `${verb} on ${date} at ${time}`;
	});

	const artwork = $derived(item.series.backdrop_url ?? item.still_url);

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
		const { id } = item;

		return leave("Failed to mark the notification as read.", () => markRead([id]));
	};

	const remove = () => {
		const { id } = item;

		return leave("Failed to delete the notification.", () => dismiss(id));
	};
</script>

<article
	bind:this={row}
	class="group relative transition-colors focus-within:bg-hover hover:bg-hover"
	aria-labelledby="notification-{item.id}"
>
	<a
		href="/series/{item.series.id}"
		data-notification
		class="flex flex-col gap-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:flex-row sm:items-start sm:gap-8"
	>
		<div
			class={cn(
				"relative aspect-video w-full shrink-0 bg-surface sm:aspect-4/3 sm:w-[40%] sm:max-w-96",
				unread &&
					"after:absolute after:top-2.5 after:left-2.5 after:size-2.5 after:rounded-full after:bg-danger",
			)}
		>
			{#if artwork}
				<Image
					src={tmdbImage(artwork, "w780")}
					srcset={tmdbSrcset(artwork, {
						w780: 780,
						w1280: 1280,
					})}
					sizes="(min-width: 60rem) 24rem, (min-width: 40rem) 40vw, 100vw"
					alt="Backdrop from {item.series.title}"
					aria-hidden="true"
				/>
			{:else if item.series.poster_url}
				<div class="mx-auto aspect-2/3 h-full">
					<Image
						src={tmdbImage(item.series.poster_url, "w342")}
						srcset={tmdbSrcset(item.series.poster_url, {
							w342: 342,
							w500: 500,
						})}
						sizes="(min-width: 40rem) 12rem, 40vw"
						alt="Poster for {item.series.title}"
						aria-hidden="true"
					/>
				</div>
			{:else}
				<BellSimpleIcon
					size="2.5rem"
					class="absolute inset-0 m-auto text-subtle"
					aria-hidden="true"
				/>
			{/if}
		</div>

		<div class="min-w-0 px-3 pb-1 sm:px-0 sm:pt-6 sm:pr-36 sm:pb-0">
			<h2 id="notification-{item.id}" class="text-lg leading-snug font-bold">
				{#if unread}<span class="sr-only">New:</span>{/if}
				{item.series.title}
			</h2>
			<p class="mt-2 text-sm text-muted sm:mt-3 sm:text-base">{item.message}</p>
			<p
				class="mt-1 inline-flex min-h-11 items-center gap-2 text-xs font-bold tracking-wide uppercase sm:mt-4 sm:min-h-0 sm:text-sm"
				aria-hidden="true"
			>
				View Now
				<CaretRightIcon size="0.9rem" weight="bold" />
			</p>
		</div>
	</a>

	<div class="absolute right-1 bottom-1 flex items-center sm:top-3 sm:right-3 sm:bottom-auto">
		<Tooltip text={releasedAt}>
			{#snippet children(trigger)}
				<Button
					{...trigger}
					variant="icon"
					class="group-focus-within:opacity-100 group-hover:opacity-100 pointer-fine:not-any-pointer-coarse:opacity-0"
					aria-label={releasedAt}
				>
					<ClockIcon size="1.125rem" />
				</Button>
			{/snippet}
		</Tooltip>

		{#if unread}
			<Tooltip text="Mark as read">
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
