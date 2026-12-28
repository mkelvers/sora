<script lang="ts">
	import { enhance } from "$app/forms";
	import { page } from "$app/state";
	import StatusBanner from "$lib/components/status-banner.svelte";
	import Avatar from "$lib/components/ui/avatar.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Dialog from "$lib/components/ui/dialog.svelte";
	import Field from "$lib/components/ui/field.svelte";
	import { Failure } from "$lib/failure";
	import { ShuffleIcon, TrashIcon } from "phosphor-svelte";

	import type { PageProps } from "./$types";

	let { data, form }: PageProps = $props();

	let selected = $derived(`${data.profile.avatar.style}:${data.profile.avatar.seed}`);
	let choices = $derived(data.choices);
	let pending = $state(false);
	let confirming = $state(false);
	let deleting = $state(false);
	let message = $derived(form?.message ?? "");

	const shown = $derived.by(() => {
		const byKey = new Map<string, typeof data.profile.avatar>();

		for (const avatar of [data.profile.avatar, ...choices]) {
			const key = `${avatar.style}:${avatar.seed}`;

			if (!byKey.has(key)) {
				byKey.set(key, avatar);
			}
		}

		return [...byKey].map(([key, avatar]) => ({
			avatar,
			key,
		}));
	});
</script>

<svelte:head>
	<title>Edit Profile - Sora</title>
</svelte:head>

<StatusBanner {message} tone="error" ondismiss={() => (message = "")} />

<form
	class="w-full max-w-xl"
	method="POST"
	action="?/save{page.url.search.replace('?', '&')}"
	{@attach enhance(() => {
		pending = true;
		message = "";
		return async ({ update, result }) => {
			if (result.type === "error") {
				message = Failure.ofForm("Failed to save the profile.", result).sentence;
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
	<h1 class="text-center text-3xl font-bold">Edit Profile</h1>

	<Field
		name="name"
		label="Name"
		class="mt-12"
		value={form?.name ?? data.profile.name}
		maxlength={40}
		autocomplete="off"
		required
	/>

	<fieldset class="mt-8">
		<legend class="float-left flex h-9 items-center text-sm text-muted">Avatar</legend>
		<div class="flex justify-end">
			<Button
				variant="ghost"
				size="sm"
				class="-mr-2"
				onclick={() =>
					(choices = choices.map((choice) =>
						`${choice.style}:${choice.seed}` === selected
							? choice
							: {
									style: choice.style,
									seed: crypto.randomUUID().slice(0, 8),
								},
					))
				}
			>
				<ShuffleIcon size="1rem" />
				More Avatars
			</Button>
		</div>

		<div class="clear-both mt-2 grid grid-cols-4 gap-3 sm:grid-cols-6">
			{#each shown as { avatar, key }, index (key)}
				<label
					class="cursor-pointer outline-2 outline-offset-2 outline-transparent transition-[outline-color] hover:outline-border-strong has-checked:outline-accent has-focus-visible:outline-accent"
				>
					<input class="sr-only" type="radio" name="avatar" value={key} bind:group={selected} />
					<Avatar {avatar} alt="Avatar option {index + 1}" />
				</label>
			{/each}
		</div>
	</fieldset>

	<div class="mt-10 flex flex-wrap items-center gap-3">
		<Button type="submit" variant="primary" class="max-sm:flex-1" loading={pending}>
			Save Profile
		</Button>
		<Button href="/profiles{page.url.search}" variant="primary" class="max-sm:flex-1">
			Cancel
		</Button>
		{#if data.deletable}
			<div class="ml-auto flex justify-end max-sm:basis-full">
				<Button
					variant="ghost"
					size="sm"
					tone="danger"
					class="-mr-2"
					disabled={pending}
					onclick={() => (confirming = true)}
				>
					<TrashIcon size="1rem" />
					Delete Profile
				</Button>
			</div>
		{/if}
	</div>
</form>

<Dialog bind:open={confirming} id="delete-profile" title="Delete {data.profile.name}?">
	<form
		class="px-4"
		method="POST"
		action="?/delete{page.url.search.replace('?', '&')}"
		{@attach enhance(() => {
			deleting = true;
			message = "";
			return async ({ update, result }) => {
				if (result.type === "error") {
					message = Failure.ofForm(`Failed to delete ${data.profile.name}.`, result).sentence;
					deleting = false;
					confirming = false;

					return;
				}

				await update();
				deleting = false;
				confirming = false;
			};
		})}
	>
		<p class="mt-4 text-center text-base text-muted">
			All of this profile's data will be gone for good: its Watchlist, lists, history, ratings and
			settings. You can't get it back.
		</p>
		<div class="mt-8 flex gap-2 sm:gap-3">
			<Button
				type="submit"
				variant="primary"
				class="min-w-0 flex-1 border-danger text-danger"
				loading={deleting}
			>
				Delete Profile
			</Button>
			<Button variant="secondary" class="min-w-0 flex-1" onclick={() => (confirming = false)}>
				Cancel
			</Button>
		</div>
	</form>
</Dialog>
