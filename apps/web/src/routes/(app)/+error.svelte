<script lang="ts">
	import { page } from "$app/state";
	import EmptyState from "$lib/components/empty-state.svelte";
	import { mascots } from "$lib/mascots";

	const missing = $derived(page.status === 404);

	const heading = $derived.by(() => {
		if (missing) {
			return "Page not found";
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
		<EmptyState
			mascot={mascots.lost}
			title={missing ? "This page wandered off." : `Error ${page.status}`}
			hint={missing
				? "Find something to watch on the home feed."
				: "Reload this page to try again."}
			recovery={missing ? "home" : "retry"}
		/>
	</div>
</section>
