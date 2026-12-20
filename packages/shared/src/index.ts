export type Json =
	| string
	| number
	| boolean
	| null
	| Json[]
	| {
			[key: string]: Json;
	  };

type ErrorClass = abstract new (...args: never[]) => Error;

/** The errors `attempt` hands back: the expected classes, or any `Error` when none are named. */
type Caught<TExpected extends ErrorClass[]> = TExpected extends []
	? Error
	: InstanceType<TExpected[number]>;

/** Exactly one of `data` and `error` is set, so checking `error` narrows `data`. */
export type Attempt<TData, TError extends Error = Error> =
	| {
			data: TData;
			error: null;
	  }
	| {
			data: null;
			error: TError;
	  };

/**
 * Settles a promise into an {@link Attempt}. Errors outside the named classes still reject;
 * with none named, every error is handed back.
 *
 * @example
 * ```ts
 * const { data, error } = await attempt(catalog.anime(id), UnknownAnimeError);
 * if (error) {
 *   return null;
 * }
 * ```
 */
export function attempt<TData, TExpected extends ErrorClass[] = []>(
	work: PromiseLike<TData>,
	...expected: TExpected
): Promise<Attempt<TData, Caught<TExpected>>>;
/** The same for synchronous `work`. Pass asynchronous work as its promise instead. */
export function attempt<TData, TExpected extends ErrorClass[] = []>(
	work: () => TData extends PromiseLike<unknown> ? never : TData,
	...expected: TExpected
): Attempt<TData, Caught<TExpected>>;

export function attempt<TData>(
	work: PromiseLike<TData> | (() => TData),
	...expected: ErrorClass[]
): Attempt<TData> | Promise<Attempt<TData>> {
	const failed = (cause: unknown) => {
		let error = new Error(String(cause), {
			cause,
		});

		if (cause instanceof Error) {
			error = cause;
		}

		if (expected.length > 0 && !expected.some((type) => error instanceof type)) {
			throw cause;
		}

		return {
			data: null,
			error,
		};
	};

	const succeeded = (data: TData) => ({
		data,
		error: null,
	});

	if ("then" in work) {
		return Promise.resolve(work).then(succeeded, failed);
	}

	try {
		return succeeded(work());
	} catch (error) {
		return failed(error);
	}
}

/** For a value the surrounding code guarantees, such as an index already checked against the length. */
export const defined = <TValue>(value: TValue | null | undefined): TValue => {
	if (value === null || value === undefined) {
		throw new TypeError("Expected a value, found none");
	}

	return value;
};

export * from "./sequence";

export * from "./time";
