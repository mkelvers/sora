<script lang="ts">
	import type { LayoutProps } from "./$types";

	let { children, params }: LayoutProps = $props();
</script>

{#key params.id}
	{@render children()}
{/key}
