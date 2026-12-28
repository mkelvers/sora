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

export function attempt<TData, TExpected extends ErrorClass[] = []>(
	work: PromiseLike<TData>,
	...expected: TExpected
): Promise<Attempt<TData, Caught<TExpected>>>;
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
		const settle = async () => {
			try {
				return succeeded(await work);
			} catch (error) {
				return failed(error);
			}
		};

		return settle();
	}

	try {
		return succeeded(work());
	} catch (error) {
		return failed(error);
	}
}

export const defined = <TValue>(value: TValue | null | undefined): TValue => {
	if (value === null || value === undefined) {
		throw new TypeError("Expected a value, found none");
	}

	return value;
};

export * from "./sequence";

export * from "./time";
