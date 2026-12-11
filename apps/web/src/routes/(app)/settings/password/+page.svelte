<script lang="ts">
	import { enhance } from "$app/forms";
	import StatusBanner from "$lib/components/status-banner.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Field from "$lib/components/ui/field.svelte";
	import Panel from "$routes/(app)/settings/components/panel.svelte";

	import type { PageProps } from "./$types";

	let { form }: PageProps = $props();

	const fields = [
		{
			autocomplete: "current-password",
			label: "Current Password",
			name: "currentPassword",
		},
		{
			autocomplete: "new-password",
			label: "New Password",
			name: "newPassword",
		},
		{
			autocomplete: "new-password",
			label: "Confirm New Password",
			name: "confirmPassword",
		},
	] as const;

	const values = $state({
		confirmPassword: "",
		currentPassword: "",
		newPassword: "",
	});

	let pending = $state(false);
	let dismissed = $state(false);

	const message = $derived.by(() => {
		if (!dismissed && form?.saved) {
			return "Password changed.";
		}

		return "";
	});
</script>

<svelte:head>
	<title>Password - Settings - Sora</title>
</svelte:head>

<StatusBanner {message} ondismiss={() => (dismissed = true)} />

<Panel
	title="Change Password"
	description="Changing your password signs you out of your other devices."
>
	<form
		class="mx-auto max-w-sm"
		method="POST"
		novalidate
		aria-busy={pending}
		use:enhance={({ formElement }) => {
			pending = true;
			dismissed = false;

			return async ({ update, result }) => {
				await update({
					reset: false,
				});

				if (result.type === "success") {
					values.currentPassword = "";
					values.newPassword = "";
					values.confirmPassword = "";
				} else if (form?.errors?.currentPassword) {
					values.currentPassword = "";
				}

				if (result.type === "failure") {
					formElement.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
				}

				pending = false;
			};
		}}
	>
		<div class="space-y-8">
			{#each fields as field (field.name)}
				<Field
					name={field.name}
					label={field.label}
					type="password"
					autocomplete={field.autocomplete}
					required
					class="[&_input]:h-10 [&_input]:border-0 [&_input]:border-b [&_input]:border-border-strong [&_input]:pl-0 [&_input]:text-base [&_input]:font-medium [&_label]:text-xs [&_label]:text-subtle"
					hint={field.name === "newPassword"
						? "Use 8 or more characters and a password different from your current one."
						: undefined}
					error={form?.errors?.[field.name]}
					bind:value={values[field.name]}
				/>
			{/each}
		</div>

		<Button type="submit" variant="primary" class="mt-10 w-full" loading={pending}>
			Change Password
		</Button>
	</form>
</Panel>
