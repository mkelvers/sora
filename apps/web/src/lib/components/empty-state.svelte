<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import type { Mascot } from "$lib/mascots";
	import { cn } from "$lib/utils";

	let {
		mascot,
		title,
		hint,
		retry = false,
		class: className,
	}: {
		mascot: Mascot;
		title: string;
		hint: string;
		retry?: boolean;
		class?: string;
	} = $props();
</script>

<section
	class={cn(
		"flex flex-col items-center border-2 border-dotted border-muted px-5 py-14 text-center",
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
		class="w-72"
	/>
	<p class="mt-8 font-bold">{title}</p>
	<p class="mt-1 text-sm text-muted">{hint}</p>
	{#if retry}
		<div class="mt-8 flex flex-wrap items-center justify-center gap-4">
			<Button variant="primary" onclick={() => location.reload()}>Retry page</Button>
			<Button href="/" variant="link">Go to Home Feed</Button>
		</div>
	{:else}
		<Button href="/" variant="primary" class="mt-8">Go to Home Feed</Button>
	{/if}
</section>
