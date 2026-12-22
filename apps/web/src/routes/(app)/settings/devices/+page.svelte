<script lang="ts">
	import Button from "$lib/components/ui/button.svelte";
	import Dropdown from "$lib/components/ui/dropdown.svelte";
	import Sheet from "$lib/components/ui/sheet.svelte";
	import { cn } from "$lib/utils";
	import { act, notice } from "$routes/(app)/notice.svelte";
	import Panel from "$routes/(app)/settings/components/panel.svelte";
	import type { SignedInDevice } from "@sora/sdk";
	import {
		CaretDownIcon,
		DotsThreeIcon,
		DesktopIcon,
		DeviceMobileIcon,
		DeviceTabletIcon,
		GlobeSimpleIcon,
		TelevisionSimpleIcon,
	} from "phosphor-svelte";

	import { getSignIns, revoke, revokeOthers } from "../devices.remote";

	const icons = {
		computer: DesktopIcon,
		phone: DeviceMobileIcon,
		tablet: DeviceTabletIcon,
		tv: TelevisionSimpleIcon,
		unknown: GlobeSimpleIcon,
	} as const;

	const shownAtFirst = 5;

	const devices = $derived(await getSignIns());

	let busy = $state<string | null>(null);
	let showAll = $state(false);
	let choosing = $state(false);
	let logoutForm = $state<HTMLFormElement>();

	const here = $derived(devices.find((device) => device.current));
	const others = $derived(devices.filter((device) => !device.current));

	const listed = $derived.by(() => {
		if (showAll) {
			return others;
		}

		return others.slice(0, shownAtFirst);
	});

	const since = (iso: string) => {
		const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);

		const units = [
			["day", 86_400],
			["hour", 3600],
			["minute", 60],
		] as const;

		const formatter = new Intl.RelativeTimeFormat("en", {
			numeric: "auto",
		});

		for (const [unit, length] of units) {
			if (Math.abs(seconds) >= length) {
				return formatter.format(Math.round(seconds / length), unit);
			}
		}

		return "just now";
	};

	const day = (iso: string) =>
		new Intl.DateTimeFormat(undefined, {
			dateStyle: "medium",
		}).format(new Date(iso));

	const stamp = (iso: string) =>
		new Intl.DateTimeFormat(undefined, {
			dateStyle: "medium",
			hour12: false,
			timeStyle: "short",
		}).format(new Date(iso));

	const withVersion = (name: string | null, version: string | null) => {
		if (!name) {
			return null;
		}

		if (version) {
			return `${name} ${version}`;
		}

		return name;
	};

	const facts = (entry: SignedInDevice) =>
		[
			["Browser", withVersion(entry.browser, entry.browser_version)],
			["System", withVersion(entry.system, entry.system_version)],
			["Signed in", stamp(entry.signed_in_at)],
			["Last active", stamp(entry.last_active_at)],
			["IP address", entry.ip_address],
		].filter((fact): fact is [string, string] => fact[1] !== null);

	const nameOf = (entry: SignedInDevice) => {
		if (entry.kind === "unknown") {
			return `Signed in ${day(entry.signed_in_at)}`;
		}

		return entry.device;
	};

	const signOut = (device: SignedInDevice) => {
		let name = device.device;

		if (device.kind === "unknown") {
			name = `the device signed in ${day(device.signed_in_at)}`;
		}

		return act(`Failed to sign out ${name}.`, async () => {
			busy = device.id;

			try {
				await revoke(device.id);
			} finally {
				busy = null;
			}

			notice.current = {
				message: `${nameOf(device)} signed out.`,
				tone: "success",
			};
		});
	};

	const signOutEverywhere = () => {
		choosing = false;

		return act("Failed to sign out your other devices.", async () => {
			busy = "everywhere";

			try {
				await revokeOthers();
			} finally {
				busy = null;
			}

			logoutForm?.requestSubmit();
		});
	};

	const signOutOthers = () => {
		choosing = false;

		return act("Failed to sign out your other devices.", async () => {
			busy = "others";

			try {
				await revokeOthers();
			} finally {
				busy = null;
			}

			notice.current = {
				message: "Every other device signed out.",
				tone: "success",
			};
			showAll = false;
		});
	};
</script>

<svelte:head>
	<title>Devices - Settings - Sora</title>
</svelte:head>

{#snippet device(entry: SignedInDevice)}
	{@const Icon = icons[entry.kind]}
	<li>
		<div class="flex items-center gap-4">
			<Icon
				size="1.75rem"
				class={cn("shrink-0 text-muted", entry.current && "text-accent-secondary")}
				aria-hidden="true"
			/>
			<div class="min-w-0 flex-1">
				<p class="truncate text-base leading-6 font-semibold">{nameOf(entry)}</p>
				<p class="text-sm text-muted">
					{#if entry.current}
						<span class="text-accent-secondary">Active now</span>
					{:else}
						Active {since(entry.last_active_at)}
					{/if}
				</p>
			</div>
			{#if !entry.current}
				<Button
					variant="plain"
					size="sm"
					class="-mt-1.5 w-24 justify-end"
					loading={busy === entry.id}
					aria-label="Sign Out {nameOf(entry)}"
					onclick={() => signOut(entry)}
				>
					Sign Out
				</Button>
			{/if}
		</div>
		<dl class="mt-4 ml-11 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
			{#each facts(entry) as [term, value] (term)}
				<div class="min-w-0">
					<dt class="text-muted">{term}</dt>
					<dd class="mt-0.5 font-medium break-words tabular-nums">{value}</dd>
				</div>
			{/each}
		</dl>
	</li>
{/snippet}

<Panel
	title="Devices"
	description="Where you're signed in. Sign out any device you don't use or know."
>
	<section class="space-y-4" aria-labelledby="this-device-heading">
		<div class="flex items-center justify-between gap-4">
			<h3 id="this-device-heading" class="text-lg font-bold">This Device</h3>
			<Button
				variant="icon"
				class="-mr-3 sm:hidden"
				aria-label="Sign Out"
				aria-haspopup="dialog"
				aria-controls="sign-out-menu"
				aria-expanded={choosing}
				loading={busy === "others" || busy === "everywhere"}
				onclick={() => (choosing = true)}
			>
				<DotsThreeIcon size="1.75rem" weight="bold" aria-hidden="true" />
			</Button>
			<div class="max-sm:hidden">
				<Dropdown variant="text" label="Sign Out of Devices">
					{#snippet trigger()}
						Sign Out
						<CaretDownIcon size="1rem" weight="bold" aria-hidden="true" />
					{/snippet}

					{#snippet children()}
						<div role="menu" aria-label="Sign Out of Devices">
							{#if others.length}
								<Button role="menuitem" variant="item" onclick={signOutOthers}>
									Sign Out Other Devices
								</Button>
							{/if}
							<Button role="menuitem" variant="item" tone="danger" onclick={signOutEverywhere}>
								Sign Out All Devices
							</Button>
						</div>
					{/snippet}
				</Dropdown>
			</div>
		</div>

		{#if here}
			<ul>
				{@render device(here)}
			</ul>
		{/if}
	</section>

	{#if others.length}
		<section class="space-y-6" aria-labelledby="other-devices-heading">
			<h3 id="other-devices-heading" class="text-lg font-bold">Other Devices</h3>

			<ul class="space-y-8">
				{#each listed as entry (entry.id)}
					{@render device(entry)}
				{/each}
			</ul>
			{#if others.length > shownAtFirst}
				<Button variant="text" class="px-0" onclick={() => (showAll = !showAll)}>
					{showAll ? "Show fewer" : `Show ${others.length - shownAtFirst} more`}
				</Button>
			{/if}
		</section>
	{/if}
</Panel>

<Sheet bind:open={choosing} id="sign-out-menu" title="Sign Out">
	{#if others.length}
		<Button variant="item" onclick={signOutOthers}>Sign Out Other Devices</Button>
	{/if}
	<Button variant="item" tone="danger" onclick={signOutEverywhere}>Sign Out All Devices</Button>
</Sheet>

<form bind:this={logoutForm} method="POST" action="/logout" hidden></form>
