<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import type { Mascot } from "$lib/mascots";
	import { cn } from "$lib/utils";
	import type { Snippet } from "svelte";

	let {
		mascot,
		title,
		hint,
		recovery,
		children,
		class: className,
	}: {
		mascot: Mascot;
		title: string;
		hint: string;
		recovery?: "home" | "retry";
		children?: Snippet;
		class?: string;
	} = $props();
</script>

<section
	class={cn(
		"flex flex-col items-center border-2 border-dotted border-muted px-5 py-6 text-center sm:py-14",
		className,
	)}
>
	<img
		src={mascot.src}
		alt={mascot.alt}
		width={mascot.width}
		height={mascot.height}
		loading="lazy"
		decoding="async"
		class="w-36 sm:w-72"
	/>
	<p class="mt-4 font-bold sm:mt-8">{title}</p>
	<p class="mt-1 text-sm text-muted">{hint}</p>
	{#if recovery === "retry"}
		<div class="mt-4 flex flex-wrap items-center justify-center gap-4 sm:mt-8">
			<Button variant="primary" onclick={() => location.reload()}>Retry page</Button>
			<Button href="/" variant="link">Go to Home Feed</Button>
		</div>
	{:else if recovery === "home"}
		<Button href="/" variant="primary" class="mt-8">Go to Home Feed</Button>
	{:else if children}
		<div class="mt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 sm:mt-8">
			{@render children()}
		</div>
	{/if}
</section>
