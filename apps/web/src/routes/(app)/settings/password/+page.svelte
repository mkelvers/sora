<script lang="ts">
	import { enhance } from "$app/forms";
	import Button from "$lib/components/ui/button.svelte";
	import Field from "$lib/components/ui/field.svelte";
	import { Failure } from "$lib/failure";
	import { notice } from "$routes/(app)/notice.svelte";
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
</script>

<svelte:head>
	<title>Password - Settings - Sora</title>
</svelte:head>

<Panel
	title="Change Password"
	description="Changing your password signs you out of your other devices."
>
	<form
		class="mx-auto max-w-sm"
		method="POST"
		novalidate
		aria-busy={pending}
		{@attach enhance(() => {
			pending = true;
			notice.current = null;
			return async ({ update, result }) => {
				if (result.type === "error") {
					notice.current = {
						message: Failure.ofForm("Failed to change your password.", result).sentence,
						tone: "error",
					};
					pending = false;

					return;
				}

				await update({
					reset: false,
				});
				if (result.type === "success") {
					values.currentPassword = "";
					values.newPassword = "";
					values.confirmPassword = "";
					notice.current = {
						message: "Password changed.",
						tone: "success",
					};
				} else if (form?.errors?.currentPassword) {
					values.currentPassword = "";
				}
				pending = false;
			};
		})}
	>
		<div class="space-y-8">
			{#each fields as field (field.name)}
				<Field
					name={field.name}
					label={field.label}
					type="password"
					autocomplete={field.autocomplete}
					required
					class="[&_input]:h-10 [&_input]:border-0 [&_input]:border-b [&_input]:border-border [&_input]:pl-0 [&_input]:text-base [&_input]:font-medium [&_input:not([aria-invalid])]:hover:border-border [&_input:not([aria-invalid])]:focus-visible:border-border [&_label]:text-xs [&_label]:text-subtle"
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
