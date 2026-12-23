<script lang="ts">
	import { enhance } from "$app/forms";
	import { page } from "$app/state";
	import logo from "$lib/assets/logo.png";
	import tmdbLogo from "$lib/assets/tmdb.svg";
	import StatusBanner from "$lib/components/status-banner.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Field from "$lib/components/ui/field.svelte";
	import { Failure } from "$lib/failure";
	import { untrack } from "svelte";

	import type { PageProps } from "./$types";

	let { form }: PageProps = $props();

	let username = $state(untrack(() => form?.username ?? ""));
	let password = $state("");
	let pending = $state(false);

	let message = $derived.by(() => {
		if (form) {
			return form.message ?? "";
		}

		if (page.url.searchParams.has("signout")) {
			return "Failed to fully sign you out. Sign in again and remove this device under devices.";
		}

		return "";
	});
</script>

<svelte:head>
	<title>Sign In - Sora</title>
	<meta name="description" content="Sign in to Sora" />
</svelte:head>

<StatusBanner {message} tone="error" ondismiss={() => (message = "")} />

<form
	class="w-full max-w-md"
	aria-labelledby="sign-in"
	method="POST"
	novalidate
	aria-busy={pending}
	{@attach enhance(() => {
		pending = true;
		message = "";
		return async ({ update, result }) => {
			if (result.type === "error") {
				message = Failure.ofForm("Failed to sign you in.", result).sentence;
				pending = false;

				return;
			}

			await update({
				reset: false,
			});
			password = "";
			pending = false;
		};
	})}
>
	<header class="flex flex-col items-center text-center">
		<img src={logo} alt="Sora logo" width="160" height="160" class="size-16" />
		<h1 id="sign-in" class="mt-6 text-3xl font-bold">Welcome Back</h1>
		<p class="mt-4 text-sm text-muted">Sign in to pick up where you left off.</p>
	</header>

	<div class="mt-12 space-y-6">
		<Field
			name="username"
			label="Username"
			type="text"
			autocomplete="username"
			autocapitalize="none"
			spellcheck={false}
			required
			error={form?.errors?.username}
			bind:value={username}
		/>
		<Field
			name="password"
			label="Password"
			type="password"
			autocomplete="current-password"
			required
			error={form?.errors?.password}
			bind:value={password}
		/>
	</div>

	<Button variant="primary" class="mt-10 w-full" type="submit" loading={pending}>Sign In</Button>

	<p class="mt-16 flex flex-col items-center gap-3 text-center text-xs text-muted">
		<img
			src={tmdbLogo}
			alt="The Movie Database (TMDB) logo"
			width="273"
			height="36"
			class="h-3 w-auto"
		/>
		This product uses the TMDB API but is not endorsed or certified by TMDB.
	</p>
</form>
