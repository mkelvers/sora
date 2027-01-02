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
			label: "Unread",
			value: "new",
		},
		{
			label: "Read",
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

	const dayOf = (moment: Date) =>
		moment.toLocaleDateString("en-US", {
			day: "numeric",
			month: "short",
		});

	const days = $derived.by(() => {
		const now = new Date();
		const yesterday = new Date(now);
		yesterday.setDate(now.getDate() - 1);

		return Map.groupBy(shown, ({ released_at }) => {
			const day = dayOf(new Date(released_at));

			if (day === dayOf(now)) {
				return "Today";
			}

			if (day === dayOf(yesterday)) {
				return "Yesterday";
			}

			return day;
		});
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
		<div class="-mt-1.5 mb-6.5 flex min-h-11 flex-wrap items-center justify-between gap-x-4">
			<h1 class="text-2xl font-bold">Notifications</h1>
			{#if unread.length}
				<Button variant="ghost" class="-mx-3 hover:bg-transparent" onclick={readAll}>
					<ChecksIcon size="1.125rem" class="max-sm:hidden" />
					Mark All as Read
				</Button>
			{/if}
		</div>

		{#if !loaded && opened && notifications.error}
			<ul>
				<LoadFailed
					message="Your notifications couldn’t be loaded."
					loading={notifications.loading}
					retry={() => notifications.refresh()}
				/>
			</ul>
		{:else if !loaded}
			<div class="flex h-12 items-center gap-10 border-b border-border pl-5" aria-hidden="true">
				<Skeleton class="h-4 w-16" />
				<Skeleton class="h-4 w-10" />
			</div>
			<ol class="flex flex-col gap-6 pt-6 pb-10 sm:gap-8" aria-hidden="true">
				{#each { length: 2 }, day (day)}
					<li class="grid gap-2 md:grid-cols-[7rem_minmax(0,1fr)] md:gap-6">
						<Skeleton class="h-5 w-16 md:mt-2" />
						<ul class="-mx-2 flex min-w-0 flex-col gap-1 md:mx-0">
							{#each { length: 3 }, index (index)}
								<li
									class="grid grid-cols-[40%_minmax(0,1fr)] gap-x-3 p-2 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center sm:gap-x-5 sm:pr-28"
								>
									<Skeleton class="aspect-video self-start" />
									<div class="min-w-0">
										<Skeleton class="h-4 w-3/4 max-w-72" />
										<Skeleton class="mt-2 h-3.5 w-full max-w-96" />
										<Skeleton class="mt-2 h-3.5 w-10" />
									</div>
								</li>
							{/each}
						</ul>
					</li>
				{/each}
			</ol>
		{:else if items.length === 0}
			<EmptyState
				mascot={mascots.emptyNotifications}
				title="All quiet for now."
				hint="We'll ring the bell when new episodes and dubs of shows you saved or watched arrive."
			/>
		{:else}
			<Tabs items={views} bind:value={view} label="Notifications" panelClass="pt-6">
				{#snippet children(current)}
					{#if shown.length}
						<ol
							class="flex flex-col gap-6 pb-10 sm:gap-8"
							aria-label={current === "new" ? "Unread notifications" : "Read notifications"}
						>
							{#each days as [day, released] (day)}
								<li class="grid gap-2 md:grid-cols-[7rem_minmax(0,1fr)] md:gap-6">
									<h2 class="text-lg font-bold md:pt-2">{day}</h2>
									<ul class="-mx-2 flex min-w-0 flex-col gap-1 md:mx-0">
										{#each released as item (item.id)}
											<li><Notification {item} unread={current === "new"} /></li>
										{/each}
									</ul>
								</li>
							{/each}
						</ol>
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
								title="No read notifications yet."
								hint="Notifications you mark as read are kept here for 30 days."
							/>
						{/if}
					{/if}
				{/snippet}
			</Tabs>
		{/if}
	</div>
</div>
