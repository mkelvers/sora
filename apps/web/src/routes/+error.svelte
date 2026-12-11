<script lang="ts">
	import { page } from "$app/state";
	import EmptyState from "$lib/components/empty-state.svelte";
	import { mascots } from "$lib/mascots";

	const missing = $derived(page.status === 404);
</script>

<svelte:head>
	<title>{missing ? "Page Not Found" : "Something Went Wrong"} - Sora</title>
</svelte:head>

<main id="main-content" tabindex="-1" class="grid min-h-dvh place-items-center px-5 py-10">
	<div class="w-full max-w-7xl">
		<h1 class="mb-8 text-2xl font-bold">{missing ? "Page Not Found" : "Something Went Wrong"}</h1>

		{#if missing}
			<EmptyState
				mascot={mascots.lost}
				recovery="home"
				title="This page wandered off."
				hint="Let's get you back to something to watch."
			/>
		{:else}
			<EmptyState
				mascot={mascots.lost}
				title={`Error ${page.status}`}
				hint="Reload this page to try again."
				recovery="retry"
			/>
		{/if}
	</div>
</main>
