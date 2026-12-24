<script lang="ts">
	import { beforeNavigate } from "$app/navigation";
	import { fromPath } from "$routes/(app)/series/[id]/watch/[episode]/address";
	import { preparations } from "$routes/(app)/series/[id]/watch/[episode]/preparation.svelte";

	const restMs = 75;

	let resting: Element | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const linkOf = ({ target }: Event) => {
		if (target instanceof Element) {
			return target.closest("a[href]");
		}

		return null;
	};

	const prepare = (link: Element | null) => {
		if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin) {
			return;
		}

		const address = fromPath(link.pathname);

		if (address) {
			preparations.prepare(address);
		}
	};

	const rest = (event: Event) => {
		const link = linkOf(event);

		if (link === resting) {
			return;
		}

		clearTimeout(timer);
		resting = link;
		timer = setTimeout(() => prepare(link), restMs);
	};

	const press = (event: Event) => prepare(linkOf(event));

	beforeNavigate(({ to, from }) => {
		const address = to && fromPath(to.url.pathname);

		if (address && to.url.pathname !== from?.url.pathname) {
			preparations.prepare(address);
		}
	});
</script>

<svelte:document onpointerover={rest} onfocusin={rest} onmousedown={press} ontouchstart={press} />
