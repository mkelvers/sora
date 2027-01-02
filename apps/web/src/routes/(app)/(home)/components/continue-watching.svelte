<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Carousel from "$lib/components/ui/carousel/carousel.svelte";
	import Content from "$lib/components/ui/carousel/content.svelte";
	import Item from "$lib/components/ui/carousel/item.svelte";
	import Next from "$lib/components/ui/carousel/next.svelte";
	import Previous from "$lib/components/ui/carousel/previous.svelte";
	import Image from "$lib/components/ui/image.svelte";
	import Tooltip from "$lib/components/ui/tooltip.svelte";
	import { audioLabel, tmdbImage, tmdbSrcset } from "$lib/utils";
	import { dismissContinueWatching, getContinueWatching } from "$routes/(app)/(home)/home.remote";
	import { act } from "$routes/(app)/notice.svelte";
	import { preparations } from "$routes/(app)/series/[id]/watch/[episode]/preparation.svelte";
	import type { ContinueWatching } from "@sora/sdk";
	import { TrashIcon } from "phosphor-svelte";

	let {
		items,
	}: {
		items: ContinueWatching[];
	} = $props();

	$effect(() => {
		const [first] = items;

		if (first) {
			preparations.renew({
				episode: String(first.episode),
				seriesId: first.series.id,
			});
		}
	});

	const label = (item: ContinueWatching, where: string) => {
		const started = item.position_seconds > 0;

		if (!where) {
			if (started) {
				return "Continue Watching";
			}

			return "Up Next";
		}

		if (started) {
			return `Continue with ${where}`;
		}

		return `Up next with ${where}`;
	};

	const remove = ({ id, title }: ContinueWatching["series"]) =>
		act(`Failed to remove ${title} from continue watching.`, () =>
			dismissContinueWatching(id).updates(
				getContinueWatching().withOverride((current) =>
					current.filter((other) => other.series.id !== id),
				),
			),
		);
</script>

{#if items.length}
	<div
		class="continue-watching-section relative z-20 col-start-1 row-start-2 min-w-0 wide:-mt-(--hero-overlap)"
	>
		<h2 id="continue-watching" class="mb-5 px-5 text-xl font-bold sm:px-10 sm:text-2xl lg:px-20">
			Continue Watching
		</h2>

		<Carousel
			class="min-w-0"
			aria-labelledby="continue-watching"
			options={{
				slidesToScroll: "auto",
				duration: 20,
			}}
		>
			{#snippet children()}
				<Content class="gap-3 pb-4 pl-3 sm:gap-4 sm:pl-8 lg:gap-7.5 lg:pl-18">
					{#each items as item (item.series.id)}
						{const where = $derived(
							item.series.format === "MOVIE" ? "" : `Episode ${item.episode}`,
						)}
						{const progress = $derived(
							item.duration_seconds && Math.min(1, item.position_seconds / item.duration_seconds),
						)}
						<Item
							class="group relative basis-[calc((100vw-3.75rem)/1.35)] last:mr-3 xs:basis-[calc((100vw-4.75rem)/2.1)] sm:basis-[calc((100vw-8.75rem)/3.25)] sm:last:mr-8 lg:basis-[calc((100vw-20.375rem)/3.25)] lg:last:mr-18 2xl:basis-[calc((100vw-22.25rem)/4.25)] hero:basis-[calc((100vw-22.25rem)/5.25)]"
						>
							<article
								class="h-full min-w-0 p-2 transition-colors group-focus-within:bg-surface group-hover:bg-surface"
							>
								<a
									href="/series/{item.series.id}/watch/{item.episode}"
									class="flex h-full flex-col"
									aria-label={
										where
											? `Continue Watching ${item.series.title}, ${where}`
											: `Continue Watching ${item.series.title}`
									}
								>
									<div class="relative aspect-video overflow-hidden bg-surface">
										{#if item.series.backdrop_url}
											<Image
												src={tmdbImage(item.series.backdrop_url, "w780")}
												srcset={tmdbSrcset(item.series.backdrop_url, {
													w780: 780,
													w1280: 1280,
												})}
												sizes="(min-width: 120rem) 17vw, (min-width: 96rem) 19vw, (min-width: 64rem) 25vw, (min-width: 40rem) 30vw, (min-width: 30em) 47vw, 74vw"
												alt="Backdrop from {item.series.title}"
												aria-hidden="true"
											/>
										{/if}
										{#if progress}
											<progress
												class="absolute inset-x-0 bottom-0 z-10 block h-1 w-full appearance-none bg-black/60 [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-black/60 [&::-webkit-progress-value]:bg-accent"
												value={progress}
												aria-label="{Math.round(progress * 100)}% watched"
											>
												{Math.round(progress * 100)}%
											</progress>
										{/if}
									</div>

									<div class="flex min-h-24 flex-1 flex-col pt-3">
										<h3 class="line-clamp-2 text-sm leading-snug font-semibold">
											{item.series.title}
										</h3>
										<p class="mt-1.5 text-sm text-muted">
											{label(item, where)}
										</p>
										{#if item.series.audio.length}
											<p class="mt-auto pt-5 text-sm text-muted">
												{audioLabel(item.series.audio)}
											</p>
										{/if}
									</div>
								</a>
							</article>

							<Tooltip text="Remove">
								{#snippet children(trigger)}
									<Button
										{...trigger}
										variant="icon"
										tone="danger"
										class="absolute right-2 bottom-2 z-10 group-focus-within:opacity-100 group-hover:opacity-100 pointer-fine:not-any-pointer-coarse:opacity-0"
										aria-label="Remove {item.series.title} from Continue Watching"
										onclick={() => remove(item.series)}
									>
										<TrashIcon size="1.125rem" />
									</Button>
								{/snippet}
							</Tooltip>
						</Item>
					{/each}
				</Content>
				<Previous class="max-sm:hidden" />
				<Next class="max-sm:hidden" />
			{/snippet}
		</Carousel>
	</div>
{/if}
