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
			return "Page Not Found";
		}

		if (unreachable) {
			return "Connection Lost";
		}

		return "Something Went Wrong";
	});
</script>

<svelte:head>
	<title>{heading} - Sora</title>
</svelte:head>

<main id="main-content" tabindex="-1" class="grid min-h-dvh place-items-center px-5 py-10">
	<div class="w-full max-w-7xl">
		<h1 class="mb-8 text-2xl font-bold">{heading}</h1>

		{#if missing}
			<EmptyState
				mascot={mascots.lost}
				title="This page wandered off."
				hint="Let's get you back to something to watch."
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
</main>
