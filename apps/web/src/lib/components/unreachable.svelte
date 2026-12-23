<script lang="ts">
	import disconnected from "$lib/assets/illustrations/disconnected.webp?inline";
	import EmptyState from "$lib/components/empty-state.svelte";
	import { pollWhileVisible } from "$lib/utils";
	import { attempt } from "@sora/shared";

	let retried = $state(false);

	const reopen = async (signal?: AbortSignal) => {
		const { data: answer } = await attempt(
			fetch(location.href, {
				cache: "no-store",
				signal,
			}),
		);

		if (answer?.ok && !signal?.aborted) {
			location.reload();
		}
	};

	const retry = async () => {
		await reopen();
		retried = true;
	};

	$effect(() => {
		const leaving = new AbortController();

		const stop = pollWhileVisible(() => {
			void reopen(leaving.signal);
		}, 5000);

		return () => {
			stop();
			leaving.abort();
		};
	});
</script>

<div aria-live="polite">
	<EmptyState
		mascot={{
			alt: "A worried little ghost holding an unplugged cable",
			height: 720,
			src: disconnected,
			width: 720,
		}}
		title={retried ? "Still can't reach Sora." : "Sora can't be reached."}
		hint="This page opens by itself once it's back."
		{retry}
	/>
</div>
