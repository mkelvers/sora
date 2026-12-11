<script lang="ts">
	import { page } from "$app/state";
	import logo from "$lib/assets/logo.png";
	import Avatar from "$lib/components/ui/avatar.svelte";
	import Button from "$lib/components/ui/button.svelte";
	import Dropdown from "$lib/components/ui/dropdown.svelte";
	import { cn, pollWhileVisible } from "$lib/utils";
	import { browse, filterBy } from "$routes/(app)/(catalog)/browse/browse.svelte";
	import { getGenres } from "$routes/(app)/(catalog)/catalog.remote";
	import { getUnread } from "$routes/(app)/notifications/notifications.remote";
	import { picker } from "$routes/(auth)/profiles/profiles.svelte";
	import type { Profile } from "@sora/sdk";
	import {
		BellSimpleIcon,
		BookmarkSimpleIcon,
		CaretDownIcon,
		CaretRightIcon,
		GearSixIcon,
		ListIcon,
		PencilSimpleIcon,
		SignOutIcon,
		UsersIcon,
	} from "phosphor-svelte";

	import Search from "./search.svelte";
	import { Search as TitleSearch } from "./searchbox.svelte";

	const search = new TitleSearch();

	let {
		profile,
		profiles,
	}: {
		profile: Profile;
		profiles: Profile[];
	} = $props();

	const unread = getUnread();
	const genres = getGenres();

	const sections = [
		{
			href: "/new",
			label: "New",
		},
		{
			href: "/popular",
			label: "Popular",
		},
		{
			href: "/simulcast",
			label: "Simulcast",
		},
		{
			href: "/calendar",
			label: "Calendar",
		},
	];

	const current = (href: string) => {
		const { pathname } = page.url;

		const here = pathname === href || pathname.startsWith(`${href}/`);

		if (!here) {
			return;
		}

		return "page";
	};

	const activeGenre = $derived.by(() => {
		if (page.url.pathname !== "/browse") {
			return;
		}

		const single = browse.genres.length === 1 && !browse.tags.length && !browse.studios.length;

		if (single) {
			return browse.genres[0];
		}
	});

	$effect(() => {
		if (page.url.pathname === "/notifications") {
			return;
		}

		return pollWhileVisible(() => unread.refresh());
	});
</script>

{#snippet genreLinks()}
	{#each genres.current ?? [] as genre (genre)}
		<li>
			<Button
				href="/browse"
				variant="item"
				aria-current={activeGenre === genre ? "page" : undefined}
				onclick={() => filterBy({ genres: [genre] })}
			>
				{genre}
			</Button>
		</li>
	{/each}
{/snippet}

{#snippet directory(compact: boolean)}
	<Button
		href="/categories"
		variant="item"
		aria-current={current("/categories")}
		class="justify-between gap-3 font-semibold text-foreground"
	>
		<span class="inline-flex items-center gap-2">
			All categories <CaretRightIcon size="1rem" />
		</span>
		{#if !compact}<span class="text-sm font-normal text-muted">Genres, tags and studios</span>{/if}
	</Button>
{/snippet}

<header class="fixed inset-x-0 top-0 z-50 h-14 bg-raised [view-transition-name:site-header]">
	<nav class="group/nav flex h-full items-center justify-end" aria-label="Primary">
		<div
			data-section-menu
			class="h-full max-xl:group-has-[[role=search]>button[aria-expanded=true]]/nav:block lg:hidden"
		>
			<Dropdown
				variant="nav"
				square
				alignment="left"
				class="mobile-menu max-h-[calc(100dvh-3.5rem)] w-[min(23rem,100vw)] overflow-y-auto overscroll-contain bg-surface max-sm:fixed! max-sm:top-14! max-sm:bottom-0! max-sm:left-0! max-sm:h-auto max-sm:w-full max-sm:**:aria-[current]:text-accent! max-sm:**:aria-[current]:shadow-[inset_0.125rem_0_0_var(--color-accent)]!"
				label="Menu"
				onclose={() => {
					if (!search.open || search.text.trim() || search.onSearch) {
						return;
					}

					if (
						document.activeElement?.closest("[data-section-menu]") &&
						matchMedia("(min-width: 64rem)").matches
					) {
						search.form?.querySelector("button")?.focus({ preventScroll: true });
					}

					search.open = false;
				}}
			>
				{#snippet trigger()}
					<ListIcon size="1.5rem" />
				{/snippet}

				{#snippet children()}
					<ul class="flex flex-col">
						<li class="group-has-[[role=search]>button[aria-expanded=true]]/nav:block sm:hidden">
							<Button
								href="/browse"
								variant="item"
								aria-current={activeGenre ? undefined : current("/browse")}
								onclick={() => filterBy({})}
							>
								Browse
							</Button>
						</li>
						{#each sections as section (section.href)}
							<li>
								<Button href={section.href} variant="item" aria-current={current(section.href)}>
									{section.label}
								</Button>
							</li>
						{/each}
					</ul>
					<section
						class="mt-2 border-t border-border pt-2 group-has-[[role=search]>button[aria-expanded=true]]/nav:block sm:hidden"
						aria-labelledby="menu-genres"
					>
						{@render directory(true)}
						<h2 id="menu-genres" class="px-5 pt-4 pb-1 text-sm text-muted">Genres</h2>
						<ul class="grid grid-cols-2 [&_a]:pr-1 [&_a]:pl-5 [&_a]:whitespace-normal">
							{@render genreLinks()}
						</ul>
					</section>
				{/snippet}
			</Dropdown>
		</div>

		<a
			href="/"
			class="inline-flex h-full items-center px-1 focus-visible:-outline-offset-2 max-xl:group-has-[[role=search]>button[aria-expanded=true]]/nav:mr-auto max-sm:mr-auto sm:px-3"
			aria-label="Home"
			aria-current={current("/")}
		>
			<img src={logo} alt="Sora logo" width="160" height="160" class="size-11" />
		</a>

		<ul
			class="mr-auto flex h-full max-xl:group-has-[[role=search]>button[aria-expanded=true]]/nav:hidden max-sm:hidden"
		>
			<li>
				<Button
					href="/browse"
					variant="nav"
					aria-current={activeGenre ? undefined : current("/browse")}
					onclick={() => filterBy({})}
				>
					Browse
				</Button>
			</li>
			<li class="h-full">
				<Dropdown
					variant="nav"
					alignment="left"
					class="max-h-[calc(100dvh-3.5rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain bg-surface"
				>
					{#snippet trigger()}Categories <CaretDownIcon size="1rem" weight="fill" />{/snippet}
					{#snippet children()}
						<section class="py-2" aria-labelledby="header-genres">
							<h2 id="header-genres" class="px-5 pt-2 pb-1 text-sm font-semibold">Genres</h2>
							<ul class="grid grid-cols-3 short:[&_a]:min-h-9 short:[&_a]:py-2">
								{@render genreLinks()}
							</ul>
						</section>
						<div class="border-t border-border py-1">{@render directory(false)}</div>
					{/snippet}
				</Dropdown>
			</li>
			{#each sections as section (section.href)}
				<li class="max-lg:hidden">
					<Button href={section.href} variant="nav" aria-current={current(section.href)}>
						{section.label}
					</Button>
				</li>
			{/each}
		</ul>

		<div class="flex h-full items-center">
			<Search {search} />

			<Button
				href="/watchlist"
				variant="nav"
				square
				class="max-sm:hidden"
				aria-label="Watchlist"
				aria-current={current("/watchlist")}
			>
				<BookmarkSimpleIcon size="1.5rem" />
			</Button>

			<Button
				href="/notifications"
				variant="nav"
				square
				class={cn(
					"relative max-sm:hidden",
					unread.current &&
						"after:absolute after:top-3.5 after:right-4 after:size-2 after:rounded-full after:bg-danger",
				)}
				aria-label={unread.current ? "Notifications, new notifications" : "Notifications"}
				aria-current={current("/notifications")}
			>
				<BellSimpleIcon size="1.5rem" />
			</Button>

			<div class="h-full">
				<Dropdown
					variant="nav"
					class="mobile-menu max-h-[calc(100dvh-3.5rem)] w-[min(21rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain bg-surface max-sm:fixed! max-sm:inset-x-0! max-sm:top-14! max-sm:bottom-0! max-sm:h-[calc(100dvh-3.5rem)] max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:overflow-hidden max-sm:**:aria-[current]:text-accent! max-sm:**:aria-[current]:shadow-[inset_0.125rem_0_0_var(--color-accent)]!"
					label={unread.current
						? `Account menu for ${profile.name}, new notifications`
						: `Account menu for ${profile.name}`}
				>
					{#snippet trigger()}
						<Avatar avatar={profile.avatar} alt="Avatar of {profile.name}" class="size-8" />
						<CaretDownIcon size="1rem" weight="fill" />
					{/snippet}

					{#snippet children()}
						<div
							role="group"
							aria-label="Account"
							class="max-sm:flex max-sm:min-h-0 max-sm:flex-1 max-sm:flex-col"
						>
							<div
								class="max-sm:min-h-0 max-sm:flex-1 max-sm:overflow-y-auto max-sm:overscroll-contain"
							>
								<Button
									href="/profiles/{profile.id}"
									variant="item"
									class="gap-3"
									aria-label="Edit Profile {profile.name}"
								>
									<Avatar avatar={profile.avatar} alt="Avatar of {profile.name}" class="size-9" />
									<span class="min-w-0 flex-1 truncate font-bold text-foreground">
										{profile.name}
									</span>
									<PencilSimpleIcon size="1.25rem" />
								</Button>

								<form
									class="contents"
									method="POST"
									action="/profiles?/select&redirect={encodeURIComponent(
										page.url.pathname + page.url.search,
									)}"
								>
									{#each profiles.filter((other) => other.id !== profile.id) as other (other.id)}
										<Button
											type="submit"
											name="profile"
											value={other.id}
											aria-label="Switch to {other.name}"
											variant="item"
											class="gap-3"
										>
											<Avatar avatar={other.avatar} alt="Avatar of {other.name}" class="size-9" />
											{other.name}
										</Button>
									{/each}
								</form>

								<Button
									href="/profiles"
									variant="item"
									class="gap-3"
									onclick={() => (picker.managing = true)}
								>
									<UsersIcon size="1.25rem" />
									Manage Profiles
								</Button>
								<Button
									href="/settings"
									variant="item"
									class="gap-3"
									aria-current={current("/settings")}
								>
									<GearSixIcon size="1.25rem" />
									Settings
								</Button>
								<Button
									href="/watchlist"
									variant="item"
									class="gap-3 sm:hidden"
									aria-current={current("/watchlist")}
								>
									<BookmarkSimpleIcon size="1.25rem" />
									Watchlist
								</Button>
								<Button
									href="/notifications"
									variant="item"
									class={cn(
										"gap-3 sm:hidden",
										unread.current && "after:size-2 after:rounded-full after:bg-danger",
									)}
									aria-current={current("/notifications")}
								>
									<BellSimpleIcon size="1.25rem" />
									Notifications
									{#if unread.current}<span class="sr-only">, new notifications</span>{/if}
								</Button>
							</div>

							<form class="contents" method="POST" action="/logout">
								<Button
									type="submit"
									variant="item"
									class="gap-3 max-sm:sticky max-sm:bottom-0 max-sm:bg-surface max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]"
								>
									<SignOutIcon size="1.25rem" />
									Sign Out
								</Button>
							</form>
						</div>
					{/snippet}
				</Dropdown>
			</div>
		</div>
	</nav>
</header>
