export const sequence = {
	/** Runs one at a time, for work that must not overlap, and stops at the first rejection. */
	all<TItem, TResult>(
		items: readonly TItem[],
		work: (item: TItem, index: number) => Promise<TResult>,
	): Promise<TResult[]> {
		const results: TResult[] = [];
		const entries = items.entries();

		const step = async (): Promise<TResult[]> => {
			const next = entries.next();

			if (next.done) {
				return results;
			}

			const [index, item] = next.value;
			results.push(await work(item, index));

			return await step();
		};

		return step();
	},

	/** Resolves to the first result that isn't `undefined` or `null`, trying items in turn. */
	first<TItem, TResult>(
		items: readonly TItem[],
		work: (item: TItem, index: number) => Promise<TResult | undefined>,
	): Promise<TResult | undefined> {
		const entries = items.entries();

		const step = async (): Promise<TResult | undefined> => {
			const next = entries.next();

			if (next.done) {
				return undefined;
			}

			const [index, item] = next.value;

			return (await work(item, index)) ?? (await step());
		};

		return step();
	},
};

/** After `signal` aborts, no more items start; those running finish. */
export const inParallel = async <TItem>(
	items: readonly TItem[],
	concurrency: number,
	work: (item: TItem) => Promise<void>,
	signal?: AbortSignal,
): Promise<void> => {
	const remaining = items.values();

	const worker = async (): Promise<void> => {
		const next = remaining.next();

		if (signal?.aborted || next.done) {
			return;
		}

		await work(next.value);
		await worker();
	};

	await Promise.all(Array.from({ length: concurrency }, worker));
};

/** `items` cut into consecutive groups of at most `size`, the last one possibly shorter. */
export const chunked = <TItem>(items: readonly TItem[], size: number): TItem[][] =>
	Array.from({ length: Math.ceil(items.length / size) }, (_, group) =>
		items.slice(group * size, (group + 1) * size),
	);
