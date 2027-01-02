<script lang="ts">
	import EmptyState from "$lib/components/empty-state.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Tabs from "$lib/components/ui/tabs.svelte";
	import { mascots } from "$lib/mascots";
	import { pollWhileVisible } from "$lib/utils";
	import { act } from "$routes/(app)/notice.svelte";
	import { ChecksIcon } from "phosphor-svelte";

	import { getLatest, getUnread, markRead } from "../notifications.remote";
	import Notification from "./notification.svelte";

	const notifications = getLatest();

	void notifications.refresh();

	const loaded = $derived(await notifications);
	const items = $derived(loaded.items);
	const unread = $derived(items?.filter((item) => item.unread) ?? []);

	const views = [
		{
			label: "New",
			value: "new",
		},
		{
			label: "Past",
			value: "past",
		},
	] as const;

	let view = $state<(typeof views)[number]["value"]>("new");

	const shown = $derived.by(() => {
		if (view === "new") {
			return unread;
		}

		return items?.filter((item) => !item.unread) ?? [];
	});

	const readAll = () => {
		const ids = unread.map((item) => item.id);

		return act("Failed to mark all notifications as read.", () => markRead(ids));
	};

	$effect(() => pollWhileVisible(() => notifications.refresh()));

	$effect(() => {
		getUnread().set(loaded.unread);
	});
</script>

<div class="page">
	<div class="mx-auto max-w-7xl">
		<h1 class="mb-8 text-2xl font-bold">Notifications</h1>

		{#if items?.length === 0}
			<EmptyState
				mascot={mascots.emptyNotifications}
				title="All quiet for now."
				hint="We'll ring the bell when new episodes and dubs of shows you saved or watched arrive."
			/>
		{:else}
			<Tabs items={views} bind:value={view} label="Notifications" panelClass="pt-6">
				{#snippet actions()}
					{#if view === "new" && unread.length}
						<Button variant="ghost" class="ml-auto hover:bg-transparent" onclick={readAll}>
							<ChecksIcon size="1.125rem" />
							<span class="max-sm:sr-only">Mark All as Read</span>
						</Button>
					{/if}
				{/snippet}

				{#snippet children(current)}
					{#if shown.length}
						<ul
							class="flex flex-col gap-4"
							aria-label={current === "new" ? "New notifications" : "Past notifications"}
						>
							{#each shown as item (item.id)}
								<li><Notification {item} unread={current === "new"} /></li>
							{/each}
						</ul>
					{:else if items}
						{#if current === "new"}
							<EmptyState
								mascot={mascots.emptyNotifications}
								title="You're all caught up."
								hint="New episodes, dubs and seasons of shows you saved or watched will appear here."
							/>
						{:else}
							<EmptyState
								mascot={mascots.emptyNotifications}
								title="No past notifications yet."
								hint="Notifications you mark as read are kept here for 30 days."
							/>
						{/if}
					{/if}
				{/snippet}
			</Tabs>
		{/if}
	</div>
</div>
