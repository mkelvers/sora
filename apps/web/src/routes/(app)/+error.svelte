<script lang="ts">
	import { page } from "$app/state";
	import EmptyState from "$lib/components/empty-state.svelte";
	import Unreachable from "$lib/components/unreachable.svelte";
	import { unanswered } from "$lib/failure";
	import { mascots } from "$lib/mascots";

	const missing = $derived(page.status === 404);
	const unreachable = $derived(unanswered(page.status));

	const heading = $derived.by(() => {
		if (missing) {
			return "Page not found";
		}

		if (unreachable) {
			return "Connection lost";
		}

		return "This page couldn't be loaded";
	});
</script>

<svelte:head>
	<title>{heading} - Sora</title>
</svelte:head>

<section class="page" aria-labelledby="page-failed">
	<div class="mx-auto max-w-7xl">
		<h1 id="page-failed" class="mb-8 text-2xl font-bold">{heading}</h1>

		{#if missing}
			<EmptyState
				mascot={mascots.lost}
				title="This page wandered off."
				hint="Find something to watch on the home feed."
			/>
		{:else if unreachable}
			<Unreachable />
		{:else}
			<EmptyState
				mascot={mascots.lost}
				title={`Error ${page.status}`}
				hint="Reload this page to try again."
				retry={() => location.reload()}
			/>
		{/if}
	</div>
</section>
