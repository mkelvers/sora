<script lang="ts">
	import { cn } from "$lib/utils";
	import EmblaCarousel from "embla-carousel";
	import type { Snippet } from "svelte";

	import { getCarousel } from "./context.svelte";

	let {
		children,
		class: className,
	}: {
		children: Snippet;
		class?: string;
	} = $props();

	const carousel = getCarousel();
</script>

<div
	class="col-start-1 row-start-1 h-full min-w-0 overflow-hidden"
	{@attach (viewport) => {
		const api = EmblaCarousel(
			viewport,
			{
				...carousel.options(),
				watchDrag: (_, event) => carousel.scrollable && !(event instanceof MouseEvent),
				watchFocus: () => carousel.scrollable,
			},
			carousel.plugins(),
		);

		api.on("init", () => carousel.attach(api));

		return () => api.destroy();
	}}
>
	<div class={cn("flex h-full", className)}>
		{@render children()}
	</div>
</div>
