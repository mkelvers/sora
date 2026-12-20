export { isWebKey } from "./proxy/client-key";

export { serveStream } from "./proxy/proxy";

export { StreamUpstreamError } from "./proxy/upstream-error";

export {
	PlaybackRequestSchema,
	type Playback,
	type PlaybackOptions,
	type PlaybackRequest,
	streams,
} from "./streams/resolve";

export type { EpisodeVersion } from "./episodes/versions";

export {
	failingAfterCalls,
	failingAfterMs,
	statusReport,
	type OperationSummary,
	type ProviderHealth,
	type ProviderStatus,
} from "./providers/health";

export type { ProviderOperation } from "./providers/calls";
