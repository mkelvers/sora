<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Carousel from "$lib/components/ui/carousel/carousel.svelte";
	import Content from "$lib/components/ui/carousel/content.svelte";
	import Item from "$lib/components/ui/carousel/item.svelte";
	import Next from "$lib/components/ui/carousel/next.svelte";
	import Previous from "$lib/components/ui/carousel/previous.svelte";
	import Image from "$lib/components/ui/image.svelte";
	import Tooltip from "$lib/components/ui/tooltip.svelte";
	import { mobileBackdrop } from "$lib/mobile-backdrop";
	import { audioLabel, cn, tmdbImage, tmdbSrcset } from "$lib/utils";
	import { filterBy } from "$routes/(app)/(catalog)/browse/browse.svelte";
	import { getLibrary } from "$routes/(app)/library.svelte";
	import type { FeaturedCard } from "@sora/sdk";
	import Fade from "embla-carousel-fade";
	import { BookmarkSimpleIcon, PauseIcon, PlayIcon } from "phosphor-svelte";
	import { prefersReducedMotion } from "svelte/motion";

	let {
		featured,
	}: {
		featured: FeaturedCard[];
	} = $props();

	const library = getLibrary();
	const delay = 10_000;

	let held = $state(-1);

	const action = (slide: FeaturedCard) => {
		const resume = library.resume.get(slide.start_id);

		if (!resume && slide.started) {
			let label = "View Series";

			if (slide.format === "MOVIE") {
				label = "View Movie";
			}

			return {
				href: `/series/${slide.start_id}`,
				label,
				plays: false,
			};
		}

		const episode = resume?.episode ?? 1;
		const format = resume?.series.format ?? slide.format;
		let verb = "Start Watching";

		if (resume) {
			verb = "Continue Watching";

			if (resume.position_seconds > 0) {
				verb = "Resume";
			}
		}

		let label = `${verb} E${episode}`;

		if (format === "MOVIE") {
			label = verb;
		}

		return {
			href: `/series/${slide.start_id}/watch/${episode}`,
			label,
			plays: true,
		};
	};

	const near = (index: number, active: number) =>
		[0, 1, featured.length - 1].includes((index - active + featured.length) % featured.length);
</script>

{#if featured.length}
	<Carousel
		class="-mb-(--hero-bleed) h-[calc(min(100svh,32rem)+var(--hero-bleed))] touch-pan-y grid-rows-1 overflow-hidden bg-black select-none [--hero-bleed:0rem] sm:h-[calc(52vw+var(--hero-bleed))] sm:min-h-[calc(22rem+var(--hero-bleed))] sm:[--hero-bleed:4rem] xl:h-[calc(100svh-3.5rem+var(--hero-bleed))] xl:[--hero-bleed:10rem] short:h-[calc(100svh-3.5rem+var(--hero-bleed))] short:min-h-0"
		aria-label="Featured series"
		options={{
			loop: true,
		}}
		plugins={[Fade()]}
	>
		{#snippet children(carousel)}
			<Content>
				{#each featured as slide, index (slide.id)}
					<Item
						class="home-hero-slide grid grid-cols-1 grid-rows-1 overflow-hidden"
						aria-label="{slide.title}, {index + 1} of {featured.length}"
						aria-hidden={index !== carousel.active}
						inert={index !== carousel.active}
					>
						<a
							href="/series/{slide.start_id}"
							class="col-start-1 row-start-1 grid max-sm:h-[100vw] max-sm:max-h-full max-sm:self-start max-sm:mask-[linear-gradient(to_bottom,black_65%,transparent)]"
							aria-label={slide.title}
							tabindex={index === carousel.active ? undefined : -1}
						>
							{#if slide.backdrop_url && near(index, carousel.active)}
								<Image
									src={tmdbImage(slide.backdrop_url, "original")}
									srcset={tmdbSrcset(slide.backdrop_url, {
										w780: 780,
										w1280: 1280,
										original: 3840,
									})}
									sizes="(min-width: 80rem) 100vw, (min-width: 40rem) calc(92vw + 7rem), 178vw"
									alt="Backdrop from {slide.title}"
									aria-hidden="true"
									class="object-top max-sm:object-[var(--mobile-backdrop-position,50%)_top]"
									{@attach mobileBackdrop}
									loading={index === carousel.active ? "eager" : "lazy"}
									fetchpriority={index === carousel.active ? "high" : "low"}
								/>
							{/if}
						</a>
					</Item>
				{/each}
			</Content>

			<Previous class="mb-[calc(var(--hero-overlap,0rem)+var(--hero-bleed))] hidden sm:grid" />
			<Next class="mb-[calc(var(--hero-overlap,0rem)+var(--hero-bleed))] hidden sm:grid" />

			<div
				class="pointer-events-none z-30 col-start-1 row-start-1 mb-[calc(var(--hero-overlap,0rem)+var(--hero-bleed))] grid min-w-0 self-end pb-8 sm:self-center sm:pb-0"
				style:--hero-delay="{delay}ms"
				{@attach () => carousel.autoplay(delay)}
			>
				{#each featured as slide, index (slide.id)}
					{const listed = $derived(library.status.has(slide.id))}
					<article
						class={cn(
							"col-start-1 row-start-1 min-w-0 self-end transition-opacity duration-500 motion-reduce:transition-none",
							index !== carousel.active && "opacity-0",
						)}
						aria-label={slide.title}
						aria-hidden={index !== carousel.active}
						inert={index !== carousel.active}
					>
						<a
							href="/series/{slide.start_id}"
							class="pointer-events-auto flex h-[calc(clamp(5rem,min(7vw,14svh),10rem)*var(--logo-scale))] w-full max-w-xs items-end justify-center px-10 max-sm:mx-auto sm:max-w-lg sm:justify-start sm:px-10 lg:px-20 xl:w-fit"
							aria-hidden="true"
							tabindex="-1"
							style:--logo-scale={slide.logo_scale}
						>
							{#if slide.logo_url && near(index, carousel.active)}
								<img
									src={tmdbImage(slide.logo_url, "w500")}
									alt="{slide.title} logo"
									decoding="async"
									class="h-[calc(clamp(5rem,min(7vw,14svh),10rem)*var(--logo-scale))] max-w-[min(90vw,calc(65vw*var(--logo-scale)))] object-contain object-bottom drop-shadow-xl/50 sm:max-w-[min(90vw,calc(28rem*var(--logo-scale)))] sm:object-bottom-left hero:max-w-[min(90vw,calc(32rem*var(--logo-scale)))]"
								/>
							{/if}
						</a>

						<p
							class="mt-5 flex min-h-5 max-w-full items-center justify-center px-5 text-xs font-normal whitespace-nowrap text-muted antialiased sm:min-h-6 sm:max-w-xl sm:justify-start sm:px-10 sm:text-sm lg:mt-6 lg:px-20 hero:min-h-7 hero:max-w-3xl hero:text-base"
						>
							{#if slide.audio.length}
								<span class="metadata-tag shrink-0">{audioLabel(slide.audio)}</span>
							{/if}
							{#if slide.genres.length}
								<span class="metadata-tag min-w-0 truncate">
									{#each slide.genres.slice(0, 4) as genre (genre)}
										<a
											href="/browse"
											onclick={() =>
												filterBy({
													genres: [genre],
												})
											}
											class="pointer-events-auto transition-colors comma-separated hover:text-foreground"
										>
											{genre}
										</a>
									{/each}
								</span>
							{/if}
						</p>

						{#if slide.overview}
							<p
								class="mt-2 hidden max-w-full px-5 text-sm leading-6 font-normal text-pretty text-muted antialiased sm:max-w-xl sm:px-10 lg:max-w-2xl lg:px-20 xl:line-clamp-3 hero:max-w-3xl hero:text-base hero:leading-7 short:hidden"
							>
								{slide.overview}
							</p>
						{/if}

						<div
							class="pointer-events-auto mt-5 flex items-center gap-2 px-5 sm:px-10 lg:mt-6 lg:px-20"
						>
							{#if slide.episode_count > 0}
								{const { href, label, plays } = $derived(action(slide))}
								<Button {href} variant="primary" class="min-w-0 max-sm:flex-1">
									{#if plays}
										<PlayIcon size="1.2rem" weight="bold" />
									{/if}
									<span class="truncate max-sm:hidden">{label}</span>
									<span class="truncate sm:hidden">{label.replace(" Watching", "")}</span>
								</Button>
								<Tooltip text={listed ? "Remove from Watchlist" : "Add to Watchlist"}>
									{#snippet children(trigger)}
										<Button
											{...trigger}
											variant="primary"
											square
											aria-label={listed ? "Remove from Watchlist" : "Add to Watchlist"}
											aria-pressed={listed}
											onclick={() => library.toggle(slide)}
										>
											<BookmarkSimpleIcon size="1.5rem" weight={listed ? "fill" : "bold"} />
										</Button>
									{/snippet}
								</Tooltip>
							{:else}
								<Button
									variant="primary"
									class="max-sm:flex-1"
									aria-pressed={listed}
									onclick={() => library.toggle(slide)}
								>
									<BookmarkSimpleIcon size="1.2rem" weight={listed ? "fill" : "bold"} />
									{listed ? "Remove from Watchlist" : "Add to Watchlist"}
								</Button>
							{/if}
						</div>
					</article>
				{/each}

				{#if featured.length > 1}
					<div
						class="col-start-1 row-start-2 mt-6 flex items-center justify-center gap-2 px-5 sm:justify-start sm:px-10 lg:px-20"
						role="group"
						aria-label="Featured series"
					>
						{#if !prefersReducedMotion.current}
							<Button
								variant="icon"
								size="sm"
								class="pointer-events-auto text-foreground"
								aria-label={carousel.stopped ? "Resume rotation" : "Pause rotation"}
								onclick={() => carousel.toggle()}
							>
								{#if carousel.stopped}
									<PlayIcon size="1.25rem" weight="fill" />
								{:else}
									<PauseIcon size="1.25rem" weight="fill" />
								{/if}
							</Button>
						{/if}
						{#each featured as item, index (item.id)}
							<button
								type="button"
								class={cn(
									"group pointer-events-auto h-8 cursor-pointer transition-[width] duration-300 ease-out outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none",
									index === carousel.active ? "w-12" : "w-6",
								)}
								aria-pressed={index === carousel.active}
								onclick={() => {
									carousel.select(index);
									held = carousel.cycle;
								}}
							>
								{#key index === carousel.active ? carousel.cycle : -1}
									<span
										class={cn(
											"relative block h-1.5 w-full overflow-hidden rounded-full bg-white/40 transition-colors duration-300 group-hover:bg-accent/60",
											index === carousel.active &&
												"after:absolute after:inset-y-0 after:left-0 after:bg-accent",
											index === carousel.active &&
												(prefersReducedMotion.current || held === carousel.cycle
													? "after:w-full"
													: "hero-progress"),
											index === carousel.active &&
												carousel.paused &&
												"after:[animation-play-state:paused]",
										)}
									>
										<span class="sr-only">Show {item.title}</span>
									</span>
								{/key}
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/snippet}
	</Carousel>
{/if}

<style>
	.hero-progress::after {
		animation: hero-progress var(--hero-delay) linear forwards;
	}

	@keyframes hero-progress {
		from {
			width: 0;
		}

		to {
			width: 100%;
		}
	}
</style>
