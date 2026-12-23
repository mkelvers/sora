<script lang="ts">
	import { enhance } from "$app/forms";
	import { page } from "$app/state";
	import StatusBanner from "$lib/components/status-banner.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Field from "$lib/components/ui/field.svelte";
	import { Failure } from "$lib/failure";

	import type { PageProps } from "./$types";

	let { form }: PageProps = $props();

	let pending = $state(false);
	let message = $derived(form?.message ?? "");
</script>

<svelte:head>
	<title>Add Profile - Sora</title>
</svelte:head>

<StatusBanner {message} tone="error" ondismiss={() => (message = "")} />

<form
	class="w-full max-w-104"
	method="POST"
	{@attach enhance(() => {
		pending = true;
		message = "";
		return async ({ update, result }) => {
			if (result.type === "error") {
				message = Failure.ofForm("Failed to create the profile.", result).sentence;
				pending = false;

				return;
			}

			await update({
				reset: false,
			});
			pending = false;
		};
	})}
>
	<h1 class="text-center text-3xl font-bold">Add Profile</h1>
	<p class="mt-4 text-center text-sm text-muted">
		Each profile has its own home page and playback settings.
	</p>

	<Field
		name="name"
		label="Name"
		class="mt-12"
		value={form?.name ?? ""}
		maxlength={40}
		autocomplete="off"
		required
	/>

	<div class="mt-10 flex gap-3">
		<Button type="submit" variant="primary" class="flex-1" loading={pending}>Add Profile</Button>
		<Button href="/profiles{page.url.search}" variant="primary" class="flex-1">Cancel</Button>
	</div>
</form>
