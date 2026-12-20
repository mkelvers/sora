/** The core trusts every `userId`, so callers must authenticate first. */
export { featured } from "./featured/featured";

export { type Notifications, notifications } from "./notifications/notifications";

export { authorizationUrl, importOptions } from "./transfer/oauth";

export {
	disconnectImport,
	exportLibrary,
	importLibrary,
	listImportConnections,
	undoImport,
} from "./transfer/transfer";

export { preferences } from "./preferences/preferences";

export { type EpisodeAddress, progress } from "./progress/progress";

export { ratings } from "./ratings/ratings";

export { recommendations } from "./recommendations/recommendations";

export { watchlist } from "./watchlist/watchlist";

export { getNowWatching } from "./progress/now-watching";
