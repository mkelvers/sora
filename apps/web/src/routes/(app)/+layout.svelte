<script lang="ts">
	import { beforeNavigate, invalidate } from "$app/navigation";
	import { navigating } from "$app/state";
	import StatusBanner from "$lib/components/status-banner.svelte";
	import { attempt } from "@sora/shared";
	import { untrack } from "svelte";

	import Header from "./components/header.svelte";
	import { Library, setLibrary } from "./library.svelte";
	import { notice } from "./notice.svelte";
	import { setTimeZone } from "./time-zone.remote";

	let { data, children } = $props();

	setLibrary(new Library());

	beforeNavigate(() => {
		notice.current = null;
	});

	$effect(() => {
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

		if (data.timeZone !== zone) {
			untrack(() => {
				attempt(setTimeZone(zone).then(() => invalidate("sora:time-zone")));
			});
		}
	});
</script>

{#if navigating.to}
	<div class="navigation-progress" role="progressbar" aria-label="Loading page"></div>
{/if}

<Header profile={data.viewer.profile} profiles={data.viewer.profiles} />

<main id="main-content" class="pt-26 sm:pt-14" tabindex="-1">
	{@render children()}
</main>

<StatusBanner
	message={notice.current?.message ?? ""}
	tone={notice.current?.tone}
	action={notice.current?.action}
	ondismiss={() => (notice.current = null)}
/>

<style>
	.navigation-progress {
		position: fixed;
		inset: 0 0 auto 0;
		z-index: 60;
		height: 2px;
		overflow: hidden;
		background: color-mix(in srgb, var(--color-accent) 25%, transparent);
		opacity: 0;
		animation: navigation-progress-in 0s linear 150ms forwards;
	}

	.navigation-progress::after {
		content: "";
		position: absolute;
		inset: 0;
		width: 40%;
		background: var(--color-accent);
		animation: navigation-progress-run 1.1s ease-in-out infinite;
	}

	@keyframes navigation-progress-in {
		to {
			opacity: 1;
		}
	}

	@keyframes navigation-progress-run {
		from {
			transform: translateX(-100%);
		}

		to {
			transform: translateX(250%);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.navigation-progress::after {
			width: 100%;
			animation: none;
		}
	}
</style>
