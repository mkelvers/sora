<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";

	let {
		message,
		loading = false,
		retry,
	}: {
		message: string;
		loading?: boolean;
		retry: () => void;
	} = $props();
</script>

<li class="col-span-full flex items-center gap-4 text-muted">
	<p role="alert">{message}</p>
	<Button variant="ghost" {loading} onclick={retry}>Try Again</Button>
</li>
