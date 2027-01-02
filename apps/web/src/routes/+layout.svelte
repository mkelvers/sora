<script lang="ts">
	import { onNavigate } from "$app/navigation";
	import favicon from "$lib/assets/favicon.png";
	import Intent from "$routes/(app)/series/[id]/watch/[episode]/components/intent.svelte";
	import { prefersReducedMotion } from "svelte/motion";

	import "./layout.css";

	let { children } = $props();

	onNavigate((navigation) => {
		const samePage = navigation.from?.url.pathname === navigation.to?.url.pathname;
		const historyStep = navigation.type === "popstate";

		const instant =
			!document.startViewTransition || prefersReducedMotion.current || samePage || historyStep;

		if (instant) {
			return;
		}

		const { promise, resolve } = Promise.withResolvers<undefined>();

		const transition = document.startViewTransition(() => {
			resolve(undefined);

			return navigation.complete.catch(() => transition.skipTransition());
		});

		// The browser rejects ready when an animation is skipped.
		void (async () => {
			try {
				await transition.ready;
			} catch (error) {
				if (error instanceof DOMException && error.name === "AbortError") {
					return;
				}

				console.warn("[Sora] Page transition could not start", error);
			}
		})();

		return promise;
	});
</script>

<svelte:window
	onpageshow={(event) => {
		if (event.persisted) {
			location.reload();
		}
	}}
/>

<svelte:head>
	<link rel="icon" href={favicon} />
	<link rel="preconnect" href="https://image.tmdb.org" />
	<meta name="theme-color" content="#000000" />
	<meta property="og:site_name" content="Sora" />
</svelte:head>

<Intent />

{@render children()}
