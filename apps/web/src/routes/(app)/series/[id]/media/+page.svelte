<script lang="ts">
	import Skeleton from "$lib/components/snippets/skeleton.svelte";
	import StatusBanner from "$lib/components/status-banner.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Tabs from "$lib/components/ui/tabs.svelte";
	import { cn } from "$lib/utils";
	import { getDetails } from "$routes/(app)/series/[id]/series.remote";
	import {
		ArrowCounterClockwiseIcon,
		ArrowsClockwiseIcon,
		CaretLeftIcon,
		ResizeIcon,
	} from "phosphor-svelte";
	import { untrack } from "svelte";

	import type { PageProps } from "./$types";
	import Filters from "./components/filters.svelte";
	import Images from "./components/images.svelte";
	import Sizing from "./components/sizing.svelte";
	import Upscale from "./components/upscale.svelte";
	import { Media } from "./media.svelte";

	let { params }: PageProps = $props();

	const id = untrack(() => params.id);

	const series = $derived(await getDetails(id));
	const media = new Media(() => id);

	let sizing = $state(false);

	const arranging = $derived(sizing && media.type === "logo" && !!series.logo_url);

	const placed = $derived(
		series.logo_scale !== 1 || series.logo_offset_x !== 0 || series.logo_offset_y !== 0,
	);

	const types = [
		{
			label: "Posters",
			value: "poster",
		},
		{
			label: "Backdrops",
			value: "backdrop",
		},
		{
			label: "Logos",
			value: "logo",
		},
	] as const;
</script>

<svelte:head>
	<title>{series.title} Artwork - Sora</title>
</svelte:head>

<StatusBanner
	message={media.error ?? ""}
	tone="error"
	ondismiss={() => (media.error = undefined)}
/>

<div
	class={cn(
		"bg-canvas px-5 text-foreground [--title:9.25rem] sm:px-10 sm:[--title:6.75rem] lg:px-16 hero:px-20",
		arranging ? "flex h-page flex-col pb-8" : "min-h-page pb-16",
	)}
>
	<header class="sticky top-14 z-10 flex h-(--title) items-end gap-2 bg-canvas pb-6 max-sm:-mt-12">
		<Button
			href="/series/{series.id}"
			variant="icon"
			class="-ml-3"
			aria-label="Back to {series.title}"
		>
			<CaretLeftIcon size="1.5rem" weight="bold" />
		</Button>
		<h1 class="text-2xl leading-11 font-bold">Artwork</h1>
	</header>

	<Tabs
		items={types}
		bind:value={
			() => media.type,
			(type) => {
				sizing = false;
				media.type = type;
			}
		}
		label="Image type"
		class="sticky top-[calc(3.5rem+var(--title))] z-10 bg-canvas"
		panelClass={arranging ? "flex min-h-0 flex-1 flex-col" : undefined}
	>
		{#snippet actions()}
			<div class="ml-auto flex items-center">
				{#if media.type === "backdrop"}
					<svelte:boundary>
						{#snippet pending()}{/snippet}

						<Upscale {series} {media} />
					</svelte:boundary>
				{/if}
				<Button
					variant="ghost"
					class="hover:bg-transparent"
					disabled={media.refreshing}
					onclick={() => media.refresh()}
				>
					<ArrowsClockwiseIcon
						size="1rem"
						weight="bold"
						class={cn(media.refreshing && "animate-spin motion-reduce:animate-none")}
					/>
					<span class="max-sm:sr-only">{media.refreshing ? "Refreshing" : "Refresh"}</span>
				</Button>
			</div>
		{/snippet}

		{#snippet children()}
			{#if arranging}
				<section class="flex min-h-0 flex-1 flex-col" aria-label="Logo size and position">
					<div class="mt-4 flex items-center justify-between gap-4">
						<Button variant="ghost" onclick={() => (sizing = false)}>
							<CaretLeftIcon size="1rem" weight="bold" />
							All Logos
						</Button>
						<Button
							variant="ghost"
							disabled={!placed}
							onclick={() =>
								media.place({
									scale: 1,
									x: 0,
									y: 0,
								})
							}
						>
							<ArrowCounterClockwiseIcon size="1rem" weight="bold" />
							Reset
						</Button>
					</div>

					<div class="@container-size mt-4 min-h-0 flex-1">
						<svelte:boundary>
							{#snippet pending()}
								<Skeleton class="mx-auto aspect-video w-[min(100cqw,calc(100cqh*16/9))]" />
							{/snippet}

							<Sizing {series} {media} />
						</svelte:boundary>
					</div>
				</section>
			{:else}
				<div class="mt-8 grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-12">
					<aside
						class="grid content-start gap-6 lg:sticky lg:top-[calc(8.5rem+var(--title))] lg:max-h-[calc(100dvh-10rem-var(--title))] lg:scrollbar-thin lg:self-start lg:overflow-y-auto"
					>
						{#if media.type === "logo" && series.logo_url}
							<Button variant="ghost" class="justify-self-start" onclick={() => (sizing = true)}>
								<ResizeIcon size="1rem" weight="bold" />
								Size and Position
							</Button>
						{/if}

						<svelte:boundary>
							{#snippet pending()}{/snippet}

							<Filters seriesId={series.id} {media} />
						</svelte:boundary>
					</aside>

					<section aria-label="Choose {media.type}">
						<svelte:boundary>
							{#snippet pending()}
								<ul
									class={cn(
										"grid gap-5",
										media.type === "poster"
											? "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6"
											: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3",
									)}
									aria-busy="true"
									aria-label="Loading images"
								>
									{#each { length: 12 }, index (index)}
										<li>
											<Skeleton class={media.type === "poster" ? "aspect-2/3" : "aspect-video"} />
										</li>
									{/each}
								</ul>
							{/snippet}

							<Images {series} {media} />
						</svelte:boundary>
					</section>
				</div>
			{/if}
		{/snippet}
	</Tabs>
</div>
