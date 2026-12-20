import { z } from "@hono/zod-openapi";
import { attempt } from "@sora/shared";

import { SoraError } from "./error";

export interface Route {
	method: string;
	path: string;
	request?: {
		params?: z.ZodType;
		query?: z.ZodType;
		body?: {
			content: {
				"application/json": {
					schema: z.ZodType;
				};
			};
		};
	};
	responses: Record<
		number,
		{
			description?: string;
			content?: Record<
				string,
				{
					schema: z.ZodType;
				}
			>;
		}
	>;
}

/** A request's `params`, `query`, or `body` as a property of its input, left optional when nothing in it is required. */
type Part<TKey extends string, TValue, TRequired extends boolean = false> = [TValue] extends [never]
	? Record<never, never>
	: TRequired extends true
		? Record<TKey, TValue>
		: Record<never, never> extends TValue
			? Partial<Record<TKey, TValue>>
			: Record<TKey, TValue>;

/** Only the parts the route has, typed as the API reads them; the client writes them as text. */
export type RequestInput<TRoute extends Route> = Part<
	"params",
	TRoute extends { request: { params: infer TParams extends z.ZodType } }
		? z.output<TParams>
		: never
> &
	Part<
		"query",
		TRoute extends { request: { query: infer TQuery extends z.ZodType } } ? z.output<TQuery> : never
	> &
	Part<
		"body",
		TRoute extends {
			request: {
				body: { content: { "application/json": { schema: infer TBody extends z.ZodType } } };
			};
		}
			? z.input<TBody>
			: never,
		true
	>;

type SuccessBody<TRoute extends Route> = {
	[TStatus in keyof TRoute["responses"] & (200 | 201)]: TRoute["responses"][TStatus] extends {
		content: { "application/json": { schema: infer TSchema extends z.ZodType } };
	}
		? z.output<TSchema>
		: never;
}[keyof TRoute["responses"] & (200 | 201)];

export type RequestBody<TRoute extends Route> = [SuccessBody<TRoute>] extends [never]
	? undefined
	: SuccessBody<TRoute>;

export type RequestResults<TRoute extends Route> =
	RequestBody<TRoute> extends { results: infer TResults } ? TResults : RequestBody<TRoute>;

export interface RequestOptions {
	/** Aborts the request, for example `AbortSignal.timeout(10_000)`. */
	signal?: AbortSignal;
	/** Headers sent with this request, over {@link SoraClientOptions.headers}. */
	headers?: Record<string, string>;
}

/** A route's input and options as arguments: the input may be left out when none of it is required. */
type Args<TRoute extends Route> =
	Record<never, never> extends RequestInput<TRoute>
		? [input?: RequestInput<TRoute>, options?: RequestOptions]
		: [input: RequestInput<TRoute>, options?: RequestOptions];

export interface SignIn {
	username: string;
	password: string;
}

export interface ChangePassword {
	currentPassword: string;
	newPassword: string;
}

/** Send `token` as an `Authorization: Bearer <token>` header in {@link SoraClientOptions.headers}. */
export interface Session {
	token: string;
	account: {
		id: string;
		name: string;
		username: string;
	};
}

export interface SoraClientOptions {
	/** The API's base URL, without the version, such as `https://api.example.com`. */
	baseUrl: string;
	/** Replaces the global `fetch`, for example to add caching or tracing. */
	fetch?: (input: Request | string | URL, init?: RequestInit) => Promise<Response>;
	headers?: Record<string, string>;
}

const InputSchema = z.object({
	body: z.unknown().optional(),
	params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
	query: z
		.record(
			z.string(),
			z.union([
				z.string(),
				z.number(),
				z.boolean(),
				z.null(),
				z.undefined(),
				z.array(z.union([z.string(), z.number(), z.null()])),
			]),
		)
		.optional(),
});

type RouteInput = z.output<typeof InputSchema>;

/**
 * A typed client for the Sora API that checks every response against the contract.
 *
 * @example
 * ```ts
 * const sora = new SoraClient({ baseUrl: "http://localhost:4000" });
 *
 * const results = await sora.request(route.searchSeries, { query: { q: "Frieren" } });
 * const listing = await sora.requestWithMeta(route.listEpisodes, {
 *   params: { series_id: results[0].id },
 * });
 * listing.results;
 * ```
 */
export class SoraClient {
	readonly #options: SoraClientOptions;

	constructor(options: SoraClientOptions) {
		this.#options = {
			...options,
			baseUrl: options.baseUrl.replace(/\/+$/u, ""),
		};
	}

	#url(path: string, params: RouteInput["params"], query: RouteInput["query"]): URL {
		const url = new URL(
			`${this.#options.baseUrl}/v1${path.replaceAll(/\{(?<name>\w+)\}/gu, (_, name: string) =>
				encodeURIComponent(String(params?.[name])),
			)}`,
		);

		for (const [name, value] of Object.entries(query ?? {})) {
			if (value === undefined || value === null) {
				continue;
			}

			// A list is comma-separated, and a null in one is how the API spells "none".
			let text = String(value);

			if (Array.isArray(value)) {
				text = value.map((item) => item ?? "none").join(",");
			}

			url.searchParams.set(name, text);
		}

		return url;
	}

	/**
	 * Resolves to the response's `results`.
	 *
	 * @throws {SoraError} on an error, or code `INVALID_RESPONSE` when the body breaks the contract.
	 */
	request<TRoute extends Route>(
		route: TRoute,
		...args: Args<TRoute>
	): Promise<RequestResults<TRoute>>;
	async request<TRoute extends Route>(route: TRoute, ...args: Args<TRoute>) {
		const body = await this.requestWithMeta(route, ...args);

		if (body instanceof Object && "results" in body) {
			return body.results;
		}

		return body;
	}

	/**
	 * Resolves to `{ meta, results }`.
	 *
	 * @throws {SoraError} as {@link SoraClient.request} does.
	 */
	requestWithMeta<TRoute extends Route>(
		route: TRoute,
		...args: Args<TRoute>
	): Promise<RequestBody<TRoute>>;
	async requestWithMeta<TRoute extends Route>(route: TRoute, ...[input, options]: Args<TRoute>) {
		const { params, query, body } = InputSchema.parse(input ?? {});

		const url = this.#url(route.path, params, query);

		let payload: string | undefined;

		if (body !== undefined) {
			payload = JSON.stringify(body);
		}

		const response = await (this.#options.fetch ?? fetch)(url, {
			body: payload,
			headers: {
				...this.#options.headers,
				...options?.headers,
				...(body !== undefined && {
					"Content-Type": "application/json",
				}),
			},
			method: route.method.toUpperCase(),
			signal: options?.signal,
		});

		if (!response.ok) {
			throw await SoraError.from(response);
		}

		const definition = route.responses[response.status];

		if (!definition) {
			throw new SoraError(
				`The API answered ${response.status}, which ${route.method.toUpperCase()} ${route.path} does not declare`,
				{
					code: "INVALID_RESPONSE",
					retryAfterSeconds: null,
					status: response.status,
				},
			);
		}

		const schema = definition.content?.["application/json"]?.schema;

		if (!schema) {
			return;
		}

		return await SoraClient.#body(response, schema, `${route.method.toUpperCase()} ${route.path}`);
	}

	/** @throws {SoraError} with code `INVALID_USERNAME_OR_PASSWORD` when the credentials are wrong. */
	async signIn(credentials: SignIn, options?: RequestOptions): Promise<Session> {
		const response = await this.#auth("sign-in/username", credentials, options);

		const signedIn = await SoraClient.#body(
			response,
			z.object({
				token: z.string(),
				user: z.object({
					id: z.string(),
					name: z.string(),
					username: z.string(),
				}),
			}),
			"POST /auth/sign-in/username",
		);

		return {
			account: {
				id: signedIn.user.id,
				name: signedIn.user.name,
				username: signedIn.user.username,
			},
			token: signedIn.token,
		};
	}

	/**
	 * Ends every session, this client's included. Use the returned token from here on.
	 *
	 * @throws {SoraError} with code `INVALID_PASSWORD` when `currentPassword` is wrong.
	 */
	async changePassword(
		passwords: ChangePassword,
		options?: RequestOptions,
	): Promise<{ token: string }> {
		const response = await this.#auth(
			"change-password",
			{
				...passwords,
				revokeOtherSessions: true,
			},
			options,
		);

		const changed = await SoraClient.#body(
			response,
			z.object({
				token: z.string(),
			}),
			"POST /auth/change-password",
		);

		return {
			token: changed.token,
		};
	}

	/** Ends the session this client's token belongs to. */
	async signOut(options?: RequestOptions): Promise<void> {
		await this.#auth("sign-out", {}, options);
	}

	static async #body<TData>(
		response: Response,
		schema: z.ZodType<TData>,
		request: string,
	): Promise<TData> {
		const json = await attempt(response.json());
		let parsed: ReturnType<typeof schema.safeParse> | null = null;

		if (!json.error) {
			parsed = schema.safeParse(json.data);
		}

		if (!parsed?.success) {
			let detail = "";

			if (parsed) {
				detail = `: ${parsed.error.message}`;
			}

			throw new SoraError(`The API's answer to ${request} does not match its contract${detail}`, {
				code: "INVALID_RESPONSE",
				retryAfterSeconds: null,
				status: response.status,
			});
		}

		return parsed.data;
	}

	/** Better Auth's endpoints answer outside the `{ meta, results }` envelope. */
	async #auth(
		path: string,
		body: SignIn | (ChangePassword & { revokeOtherSessions: boolean }) | Record<string, never>,
		options: RequestOptions | undefined,
	): Promise<Response> {
		const response = await (this.#options.fetch ?? fetch)(
			`${this.#options.baseUrl}/v1/auth/${path}`,
			{
				body: JSON.stringify(body),
				headers: {
					// Better Auth checks this on requests like Node's fetch; browsers send their own.
					Origin: new URL(this.#options.baseUrl).origin,
					...this.#options.headers,
					...options?.headers,
					"Content-Type": "application/json",
				},
				method: "POST",
				signal: options?.signal,
			},
		);

		if (!response.ok) {
			throw await SoraError.from(response);
		}

		return response;
	}
}
