<script lang="ts">
	import EmptyState from "$lib/components/empty-state.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Input from "$lib/components/ui/input.svelte";
	import { mascots } from "$lib/mascots";
	import { filterBy } from "$routes/(app)/(catalog)/browse/browse.svelte";

	import { getStudios } from "../catalog.remote";
	import type { PageProps } from "./$types";
	import { CategorySearch } from "./search";

	let { data }: PageProps = $props();
	let query = $state("");

	const search = $derived(new CategorySearch(query));
	let requested = $state("");
	let previous = $state<string[]>([]);
	const term = $derived(search.studioQuery);

	const studios = $derived.by(() => {
		if (term && requested === term) {
			return getStudios(term);
		}
	});

	$effect(() => {
		const next = term;

		if (!next) {
			requested = "";
			previous = [];

			return;
		}

		const timer = setTimeout(() => (requested = next), 250);

		return () => clearTimeout(timer);
	});

	$effect(() => {
		if (studios?.current) {
			previous = studios.current;
		}
	});

	const names = $derived([...new Set([...data.studios, ...(studios?.current ?? previous)])]);

	const sections = $derived([
		{
			id: "genres",
			label: "Genres",
			links: data.genres.map((genre) => ({
				label: genre,
				preset: {
					genres: [genre],
				},
			})),
		},
		{
			id: "tags",
			label: "Tags",
			links: data.tags
				.map((tag) => ({
					label: tag.name,
					preset: {
						tags: [tag.name],
					},
				}))
				.toSorted((left, right) => left.label.localeCompare(right.label)),
		},
		{
			id: "studios",
			label: "Studios",
			links: names.map((studio) => ({
				label: studio,
				preset: {
					studios: [studio],
				},
			})),
		},
	]);

	const filtered = $derived.by(() =>
		sections
			.map((section) => ({
				...section,
				links: section.links.filter((link) => search.matches(link.label, section.label)),
			}))
			.filter((section) => section.links.length > 0),
	);
</script>

<svelte:head>
	<title>Anime Categories - Sora</title>
</svelte:head>

<div class="page overflow-x-clip">
	<div class="mx-auto w-full max-w-264">
		<div class="mb-8 flex flex-wrap items-center gap-x-8 gap-y-4">
			<h1 class="text-2xl font-bold">Categories</h1>
			<Input
				id="category-search"
				type="search"
				aria-label="Search categories"
				placeholder="Search categories"
				bind:value={query}
				class="h-9 min-w-0 basis-full border-x-0 border-t-0 px-0 focus-visible:border-muted focus-visible:outline-muted sm:flex-1 sm:basis-0"
			/>
		</div>

		{#if filtered.length > 1}
			<nav aria-label="Jump to category" class="mb-8 flex flex-wrap gap-x-6 border-b border-border">
				{#each filtered as section (section.id)}
					<a
						href="#categories-{section.id}"
						class="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted hover:text-foreground"
					>
						{section.label}
					</a>
				{/each}
			</nav>
		{/if}
		{#each filtered as section (section.id)}
			<section class="mb-12" aria-labelledby="categories-{section.id}">
				<h2
					id="categories-{section.id}"
					tabindex="-1"
					class="mb-4 w-fit scroll-mt-32 text-lg font-bold focus:outline-none focus-visible:underline focus-visible:underline-offset-4 sm:scroll-mt-20"
				>
					{section.label}
				</h2>
				<ul class="-mx-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
					{#each section.links as link (link.label)}
						<li>
							<Button
								href="/browse"
								variant="item"
								size="sm"
								class="whitespace-normal"
								onclick={() => filterBy(link.preset)}
							>
								{link.label}
							</Button>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
		{#if studios?.error}
			<div role="alert" class="flex flex-wrap items-center gap-4 text-sm text-muted">
				<p>Couldn't search all studios.</p>
				<Button variant="text" onclick={() => studios?.refresh()}>Try again</Button>
			</div>
		{:else if term && (!studios || studios.loading)}
			<p role="status" class="text-sm text-muted">Searching studios…</p>
		{:else if filtered.length === 0}
			<EmptyState
				mascot={mascots.emptySearch}
				title="No matching categories"
				hint="Try a different genre, tag, or studio."
			>
				<Button
					variant="primary"
					onclick={() => {
						query = "";
						document.querySelector<HTMLInputElement>("#category-search")?.focus();
					}}
				>
					Clear search
				</Button>
			</EmptyState>
		{/if}
	</div>
</div>
