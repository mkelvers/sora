<script lang="ts">
	import { cn } from "$lib/utils";
	import type { HTMLImgAttributes } from "svelte/elements";

	let {
		src,
		alt,
		class: className,
		loading = "lazy",
		onready,
		sources,
		...rest
	}: Omit<HTMLImgAttributes, "src" | "alt" | "onload"> & {
		src: string;
		alt: string;
		onready?: () => void;
		sources?: {
			media: string;
			sizes?: string;
			srcset: string;
		}[];
	} = $props();

	let loaded = $state(false);
</script>

<picture class="relative block size-full overflow-hidden bg-surface">
	{#each sources ?? [] as source (source.media)}
		<source media={source.media} sizes={source.sizes} srcset={source.srcset} />
	{/each}
	<img
		{...rest}
		{src}
		{alt}
		{loading}
		class={cn(
			"absolute inset-0 size-full object-cover transition-opacity duration-300",
			className,
			!loaded && "opacity-0",
		)}
		decoding="async"
		onload={() => {
			loaded = true;
			onready?.();
		}}
	/>
</picture>
