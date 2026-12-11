<script lang="ts">
	import EmptyState from "$lib/components/empty-state.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import { mascots } from "$lib/mascots";
	import { onVisible } from "$lib/utils";
	import { getPage } from "$routes/(app)/(catalog)/catalog.remote";
	import type { CatalogRequest } from "$routes/(app)/(catalog)/catalog.remote";
	import Poster from "$routes/(app)/components/poster.svelte";
	import { CircleNotchIcon } from "phosphor-svelte";

	let {
		request,
		title,
		empty,
	}: {
		request: CatalogRequest;
		title: string;
		empty: {
			title: string;
			hint: string;
			reset?: () => void;
		};
	} = $props();

	let count = $state(1);

	const queries = $derived(
		Array.from(
			{
				length: count,
			},
			(_, index) =>
				getPage({
					...request,
					page: index + 1,
				}),
		),
	);

	const pages = $derived(await Promise.all(queries));

	const items = $derived.by(() => {
		const seen = new Set<string>();

		return pages
			.flatMap((page) => page.items)
			.filter((item) => !seen.has(item.card.id) && !!seen.add(item.card.id));
	});

	const hasNextPage = $derived(pages.at(-1)?.hasNextPage ?? false);
	const sections = $derived([...Map.groupBy(items, (item) => item.group)]);

	$effect(() => {
		const waiting = queries.filter((_, index) => pages[index]?.preparing);

		if (!waiting.length) {
			return;
		}

		const timer = setTimeout(() => {
			for (const query of waiting) {
				query.refresh();
			}
		}, 1000);

		return () => clearTimeout(timer);
	});
</script>

{#each sections as [group, entries], index (group)}
	<section class="mb-12" aria-labelledby="catalog-section-{index}">
		<h2 id="catalog-section-{index}" class={group ? "mb-4 text-lg font-bold" : "sr-only"}>
			{group ?? title}
		</h2>
		<ul
			class="grid grid-cols-2 items-start gap-x-3 gap-y-8 sm:gap-x-4 lg:gap-x-7.5 lg:gap-y-12 @min-[34rem]:grid-cols-3 @min-[42rem]:grid-cols-4 @min-[56rem]:grid-cols-5 @min-[64rem]:grid-cols-6"
		>
			{#each entries as item (item.card.id)}
				<li class="[&_a>h3]:line-clamp-none [&_h3]:min-h-0">
					<Poster card={item.card} meta={item.meta} />
				</li>
			{/each}
		</ul>
	</section>
{/each}

{#if !items.length && !hasNextPage}
	{#if pages.some((page) => page.preparing)}
		<EmptyState
			mascot={mascots.preparing}
			title="We're getting these titles ready."
			hint="They'll show up here as soon as they're done."
		/>
	{:else if empty.reset}
		<EmptyState mascot={mascots.emptySearch} title={empty.title} hint={empty.hint}>
			<Button variant="primary" onclick={empty.reset}>Reset filters</Button>
		</EmptyState>
	{:else}
		<EmptyState mascot={mascots.emptySearch} title={empty.title} hint={empty.hint} />
	{/if}
{/if}

{#if hasNextPage}
	{#key pages.length}
		<div
			class="flex min-h-24 items-center justify-center"
			aria-live="polite"
			{@attach onVisible(() => {
				if (pages.length === count) {
					count += 1;
				}
			}, "600px 0px")}
		>
			{#if pages.length < count}
				<CircleNotchIcon
					size="2rem"
					weight="bold"
					class="animate-spin text-accent motion-reduce:animate-none"
					role="status"
					aria-label="Loading more anime"
				/>
			{:else}
				<span class="sr-only">More anime load automatically while scrolling.</span>
			{/if}
		</div>
	{/key}
{/if}
