<script lang="ts">
	import Switch from "$lib/components/ui/switch.svelte";
	import { act, notice } from "$routes/(app)/notice.svelte";
	import Panel from "$routes/(app)/settings/components/panel.svelte";
	import Row from "$routes/(app)/settings/components/row.svelte";
	import {
		getProfilePreferences,
		saveProfilePreferences,
	} from "$routes/(app)/settings/settings.remote";
	import type { ProfilePreferences } from "@sora/sdk";

	const profile = $derived(await getProfilePreferences());

	const save = (notifications: Partial<ProfilePreferences["notifications"]>) =>
		act("Failed to save your notification settings.", async () => {
			await saveProfilePreferences({
				notifications,
			}).updates(
				getProfilePreferences().withOverride((current) => ({
					...current,
					notifications: {
						...current.notifications,
						...notifications,
					},
				})),
			);
			notice.current = {
				message: "Notification settings saved.",
				tone: "success",
			};
		});
</script>

<svelte:head>
	<title>Notifications - Settings - Sora</title>
</svelte:head>

<Panel
	title="Notifications"
	description="Which releases of titles on your Watchlist, and ones you've watched, notify you. Turn all three off to mute them."
>
	<Row
		label="New Seasons and Films"
		description="A new season or film of a title you follow is announced or comes out."
		controlId="notify-premieres"
	>
		{#snippet children({ describedby })}
			<Switch
				id="notify-premieres"
				icons
				aria-describedby={describedby}
				bind:checked={() => profile.notifications.premieres, (on) => save({ premieres: on })}
			/>
		{/snippet}
	</Row>

	<Row
		label="New Episodes"
		description="New episodes of a title you follow come out."
		controlId="notify-episodes"
	>
		{#snippet children({ describedby })}
			<Switch
				id="notify-episodes"
				icons
				aria-describedby={describedby}
				bind:checked={() => profile.notifications.episodes, (on) => save({ episodes: on })}
			/>
		{/snippet}
	</Row>

	<Row
		label="English Dubs"
		description="An English dub of a title you follow comes out."
		controlId="notify-dubs"
	>
		{#snippet children({ describedby })}
			<Switch
				id="notify-dubs"
				icons
				aria-describedby={describedby}
				bind:checked={() => profile.notifications.dubs, (on) => save({ dubs: on })}
			/>
		{/snippet}
	</Row>
</Panel>
