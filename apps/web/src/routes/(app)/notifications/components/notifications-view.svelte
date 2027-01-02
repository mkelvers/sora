<script lang="ts">
	import EmptyState from "$lib/components/empty-state.svelte";
	import LoadFailed from "$lib/components/load-failed.svelte";
	import Skeleton from "$lib/components/snippets/skeleton.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Tabs from "$lib/components/ui/tabs.svelte";
	import { mascots } from "$lib/mascots";
	import { pollWhileVisible } from "$lib/utils";
	import { getContinueWatching } from "$routes/(app)/(home)/home.remote";
	import { act } from "$routes/(app)/notice.svelte";
	import { attempt } from "@sora/shared";
	import { ChecksIcon } from "phosphor-svelte";
	import { onMount, untrack } from "svelte";

	import { getLatest, getUnread, markRead } from "../notifications.remote";
	import Notification from "./notification.svelte";

	const notifications = getLatest();
	const continuing = getContinueWatching();
	const known = new Set<string>();

	let opened = $state(false);

	const loaded = $derived.by(() => {
		if (!opened) {
			return null;
		}

		return notifications.current;
	});

	const items = $derived(loaded?.items ?? []);
	const unread = $derived(items.filter((item) => item.unread));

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

		return items.filter((item) => !item.unread);
	});

	const readAll = async () => {
		const ids = unread.map((item) => item.id);
		const tab = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
		const done = await act("Failed to mark all notifications as read.", () => markRead(ids));

		if (done) {
			tab?.focus();
		}
	};

	onMount(async () => {
		await attempt(notifications.refresh());
		opened = true;
	});

	$effect(() => pollWhileVisible(() => notifications.refresh()));

	$effect(() => {
		if (loaded) {
			getUnread().set(loaded.unread);
		}
	});

	$effect(() => {
		const added = items.map((item) => item.id).filter((id) => !known.has(id));

		if (!added.length) {
			return;
		}

		untrack(async () => {
			const { error } = await attempt(continuing.refresh());

			if (!error) {
				for (const id of added) {
					known.add(id);
				}
			}
		});
	});
</script>

<div class="page">
	<div class="mx-auto max-w-7xl">
		<h1 class="mb-8 text-2xl font-bold">Notifications</h1>

		{#if !loaded && opened && notifications.error}
			<ul>
				<LoadFailed
					message="Your notifications couldn’t be loaded."
					loading={notifications.loading}
					retry={() => notifications.refresh()}
				/>
			</ul>
		{:else if !loaded}
			<div class="flex h-12 items-center gap-4 border-b border-border" aria-hidden="true">
				<Skeleton class="h-4 w-12 sm:mx-5" />
				<Skeleton class="h-4 w-12" />
			</div>
			<ul class="flex flex-col gap-4 pt-6" aria-hidden="true">
				{#each { length: 3 }, index (index)}
					<li class="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-8">
						<Skeleton class="aspect-video w-full shrink-0 sm:aspect-4/3 sm:w-[40%] sm:max-w-96" />
						<div class="w-full min-w-0 px-3 pb-1 sm:px-0 sm:pt-6 sm:pr-36 sm:pb-0">
							<Skeleton class="h-6 w-2/3 max-w-80" />
							<Skeleton class="mt-3 h-4 w-full max-w-md" />
							<Skeleton class="mt-4 h-4 w-24" />
						</div>
					</li>
				{/each}
			</ul>
		{:else if items.length === 0}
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
					{:else}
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
