import type { z } from "@hono/zod-openapi";

import type { PlaybackMeta as Meta } from "./openapi/schemas";

export type {
	AnimeSeason,
	Episode,
	FranchisePart,
	Release,
	ScheduledEpisode,
	Series,
	FeaturedCard,
	SeriesCard,
	SeriesImage,
	Tag,
	UpcomingSeries,
} from "@sora/core/models/series";

export type {
	ContinueWatching,
	List,
	NextEpisode,
	Notification,
	PlaybackPreferences,
	PlaybackPreferencesUpdate,
	ProfilePreferences,
	ProfilePreferencesUpdate,
	Progress,
	Rating,
	SeriesProgress,
	SubtitleStyle,
	WatchlistEntry,
	WatchlistStatus,
	WatchlistStatusEntry,
} from "@sora/core/models/library";

export type { PlaybackMedia, SkipSegment } from "@sora/core/models/playback";

export type { SignedInDevice } from "@sora/core/models/account";

export type {
	ImportAuthorization,
	ImportConnection,
	ImportOptions,
	ImportUndo,
	LibraryExport,
	LibraryImport,
	LibraryImportReport,
} from "@sora/core/models/transfer";

export type { Profile, ProfileAvatar } from "@sora/core/models/account";

export type PlaybackMeta = z.infer<typeof Meta>;
