<script lang="ts">
	import Skeleton from "$lib/components/snippets/skeleton.svelte";

	import NotificationsView from "./components/notifications-view.svelte";
</script>

<svelte:head>
	<title>Notifications - Sora</title>
</svelte:head>

<svelte:boundary>
	<NotificationsView />

	{#snippet pending()}
		<div class="page">
			<div class="mx-auto max-w-7xl">
				<div class="-mt-1.5 mb-6.5 flex min-h-11 items-center">
					<h1 class="text-2xl font-bold">Notifications</h1>
				</div>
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
			</div>
		</div>
	{/snippet}
</svelte:boundary>
