export { SoraError } from "./error";

export {
	SoraClient,
	type ChangePassword,
	type RequestBody,
	type RequestInput,
	type RequestOptions,
	type RequestResults,
	type Route,
	type Session,
	type SignIn,
	type SoraClientOptions,
} from "./sora";

export { route } from "@sora/api/contract";

export { chooseVersion } from "@sora/core/playback/choice";

export type {
	AnimeSeason,
	ContinueWatching,
	Episode,
	FranchisePart,
	List,
	NextEpisode,
	Notification,
	PlaybackMedia,
	PlaybackMeta,
	PlaybackPreferences,
	ProfilePreferences,
	ImportConnection,
	ImportOptions,
	ImportUndo,
	LibraryExport,
	LibraryImport,
	LibraryImportReport,
	SignedInDevice,
	PlaybackPreferencesUpdate,
	Profile,
	ProfileAvatar,
	Progress,
	Release,
	ScheduledEpisode,
	Series,
	FeaturedCard,
	SeriesCard,
	SeriesImage,
	SeriesProgress,
	SkipSegment,
	SubtitleStyle,
	Tag,
	UpcomingSeries,
	WatchlistEntry,
	WatchlistStatus,
	WatchlistStatusEntry,
} from "@sora/api/models";
