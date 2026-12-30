<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import { getImages } from "$routes/(app)/series/[id]/media/media.remote";
	import type { Media } from "$routes/(app)/series/[id]/media/media.svelte";
	import { getDetails } from "$routes/(app)/series/[id]/series.remote";
	import type { Series } from "@sora/sdk";
	import { SparkleIcon } from "phosphor-svelte";

	let {
		series,
		media,
	}: {
		series: Series;
		media: Media;
	} = $props();

	const id = $derived(series.id);
	const images = $derived(await getImages(id));

	const selected = $derived(
		images.find(
			(image) =>
				image.type === "backdrop" &&
				!image.upscaled &&
				series.backdrop_url?.split("/").at(-1) === image.url.split("/").at(-1),
		),
	);

	const working = $derived(
		images.some((image) => image.upscale === "queued" || image.upscale === "upscaling"),
	);

	const finished = $derived(images.filter((image) => image.upscaled).length);

	$effect(() => {
		if (!working) {
			return;
		}

		const timer = setInterval(() => getImages(id).refresh(), 2000);

		return () => clearInterval(timer);
	});

	$effect(() => {
		if (finished > 0) {
			getDetails(id).refresh();
		}
	});
</script>

{#if selected && (selected.upscale === null || selected.upscale === "failed")}
	<Button
		variant="ghost"
		class="hover:bg-transparent"
		disabled={media.upscaling}
		onclick={() => media.upscale(selected.url)}
	>
		<SparkleIcon size="1rem" weight="bold" />
		<span class="max-sm:sr-only">
			{selected.upscale === "failed" ? "Retry upscale" : "Upscale"}
		</span>
	</Button>
{/if}
