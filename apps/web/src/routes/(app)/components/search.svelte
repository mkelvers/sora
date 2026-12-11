<script lang="ts">
	import Skeleton from "$lib/components/snippets/skeleton.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import { cn } from "$lib/utils";
	import { MagnifyingGlassIcon } from "phosphor-svelte";

	import type { Search } from "./searchbox.svelte";
	import Suggestions from "./suggestions.svelte";

	let { search }: { search: Search } = $props();
</script>

<svelte:window onkeydown={search.shortcut} />

<form
	bind:this={search.form}
	class="relative flex h-full max-sm:absolute max-sm:inset-x-0 max-sm:top-13.75 max-sm:h-12.25 max-sm:bg-surface"
	role="search"
	action="/search"
	onsubmit={search.submit}
	onfocusin={() => (search.focused = true)}
	onfocusout={search.leave}
>
	<div
		class={cn(
			"flex items-center overflow-hidden bg-surface transition-[width,flex-grow] duration-260 ease-out motion-reduce:transition-none max-sm:visible max-sm:w-full",
			search.open ? "sm:w-[min(22.5rem,calc(100vw-24rem))]" : "invisible w-0",
		)}
	>
		<MagnifyingGlassIcon size="1.25rem" class="ml-4 shrink-0 text-muted sm:hidden" />
		<input
			bind:this={search.input}
			bind:value={search.text}
			name="q"
			maxlength="200"
			type="text"
			placeholder="Search titles and categories"
			autocomplete="off"
			spellcheck="false"
			role="combobox"
			aria-label="Search titles and categories"
			aria-autocomplete="list"
			aria-controls="search-suggestions"
			aria-expanded={search.shown}
			aria-activedescendant={search.activeId}
			oninput={search.edit}
			onkeydown={search.keydown}
			class="h-full min-w-0 flex-1 bg-transparent pr-3 pl-5 text-sm text-foreground placeholder:text-subtle focus-visible:-outline-offset-2 max-sm:pl-3 max-sm:text-base"
		/>
	</div>

	<Button
		variant="nav"
		square
		class="max-sm:hidden"
		aria-label="Search"
		aria-expanded={search.open}
		onclick={search.toggle}
	>
		<MagnifyingGlassIcon size="1.5rem" />
	</Button>

	{#if search.shown}
		<div
			bind:this={search.panel}
			id="search-suggestions"
			class="absolute top-full right-0 max-h-[calc(100dvh-3.5rem)] w-full overflow-y-auto overscroll-contain bg-surface pt-1.5 shadow-lg transition-[opacity,translate] duration-140 outline-none max-sm:h-[calc(100dvh-6.5rem)] max-sm:shadow-none starting:-translate-y-1 starting:opacity-0"
			role="listbox"
			aria-label="Suggestions"
			tabindex="-1"
			onpointerdown={(event) => event.preventDefault()}
		>
			{#snippet loading()}
				<span class="sr-only" role="status">Searching</span>
				{#each { length: 4 }, index (index)}
					<div class="flex items-center gap-3.5 px-4 py-2" aria-hidden="true">
						<Skeleton class="aspect-2/3 w-10" />
						<div class="grid flex-1 gap-2">
							<Skeleton class="h-3.5 w-7/10" />
							<Skeleton class="h-3 w-3/10" />
						</div>
					</div>
				{/each}
			{/snippet}

			{#if search.typing}
				{@render loading()}
			{:else}
				{#key search.term}
					<svelte:boundary>
						<Suggestions term={search.term} active={search.active} />

						{#snippet pending()}
							{@render loading()}
						{/snippet}

						{#snippet failed()}
							<p class="px-4 py-5 text-sm text-muted">Search isn’t available right now.</p>
						{/snippet}
					</svelte:boundary>
				{/key}
			{/if}
		</div>
	{/if}
</form>
