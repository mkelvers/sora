import { z } from "zod";

import { LanguageSchema, CardSchema } from "./series";

export const SubtitleChoiceSchema = z
	.object({
		kind: z.enum(["dialogue", "signs", "captions"]).nullable().meta({
			description: "What the track carries; `null` when that is not clear.",
		}),
		language: z.string().min(1).max(35).meta({
			description: "BCP 47 language tag of the track.",
			example: "en",
		}),
		variant: z.string().min(1).max(80).optional().meta({
			description: "The selected track variant, when the player can identify it.",
		}),
	})
	.meta({
		description:
			"A subtitle track to pick again, preferring its variant, language, and kind when available.",
		id: "SubtitleChoice",
	});

export const SubtitlePreferencesSchema = z
	.object({
		dub: SubtitleChoiceSchema.nullable().optional(),
		sub: SubtitleChoiceSchema.nullable().optional(),
	})
	.meta({
		description:
			"The subtitles picked for a sub and for a dub: a track to pick again, or `null` for none. An audio left out shows its default track.",
		id: "SubtitlePreferences",
	});

const SubtitleColorSchema = z.enum([
	"white",
	"black",
	"red",
	"green",
	"blue",
	"yellow",
	"cyan",
	"magenta",
]);

export const SubtitleStyleSchema = z
	.object({
		background_color: SubtitleColorSchema.meta({
			description: "Colour of the box behind each line.",
		}),
		background_opacity: z
			.union([z.literal(0), z.literal(25), z.literal(50), z.literal(75), z.literal(100)])
			.meta({
				description: "How opaque the box behind each line is, in percent; `0` shows no box.",
			}),
		edge: z.enum(["outline", "shadow", "none"]).meta({
			description:
				"What sets each character off from the picture: an `outline` around it, a soft `shadow` around it, or `none`. Black, or white around black text.",
		}),
		edge_width: z.enum(["thin", "medium", "thick"]).meta({
			description: "How thick the outline or shadow is.",
		}),
		size: z.enum(["small", "medium", "large"]).meta({
			description:
				"How large the text is: `small` is three quarters of `medium`, `large` one and a half times it.",
		}),
		text_color: SubtitleColorSchema.meta({
			description: "Colour of the text.",
		}),
	})
	.meta({
		description:
			"How subtitles look in the player, at the bottom of the picture. Applies to subtitle tracks only; burned-in subtitles are part of the picture.",
		id: "SubtitleStyle",
	});

export const PlaybackPreferencesSchema = z
	.object({
		audio: LanguageSchema.nullable().meta({
			description: "The version to play when an episode has it; `null` for the first it has.",
		}),
		auto_skip: z.boolean().meta({
			description: "Whether openings and endings are skipped without asking.",
		}),
		autoplay_next: z.boolean().meta({
			description: "Whether the next episode starts by itself when one ends.",
		}),
		quality: z.number().int().positive().nullable().meta({
			description:
				"The tallest picture to play, in pixels of height, such as `1080`. A stream without it plays the next lower one. `null` lets the player choose by connection speed, starting from the best.",
			example: 1080,
		}),
		subtitle_style: SubtitleStyleSchema,
		subtitle_style_changed: z.boolean().meta({
			description:
				"Whether any part of `subtitle_style` differs from its default, so resetting it would change something.",
		}),
		subtitles: SubtitlePreferencesSchema,
	})
	.meta({
		id: "PlaybackPreferences",
	});

export const ProgressSchema = z
	.object({
		duration_seconds: z.number().int().meta({
			description: "How long the episode runs, in seconds.",
			example: 1420,
		}),
		episode: z.number().int().meta({
			description: "The episode's number in the series, from 1.",
		}),
		finished: z.boolean().meta({
			description:
				"Whether the profile stopped where the episode is over, as the player it watched in judged: it played to the end, or stopped in or after its ending. Playing part of a finished episode again leaves it finished, unless the profile finished every episode of the series: then it starts a rewatch, whose progress this is from then on. Play a finished episode from the start.",
		}),
		position_seconds: z.number().int().meta({
			description: "Where the profile stopped, in seconds from the start.",
			example: 754,
		}),
		series_id: z.string(),
		watched_at: z.string().meta({
			description: "When the profile last played the episode, as an ISO 8601 timestamp.",
			example: "2026-10-01T18:00:00.000Z",
		}),
	})
	.meta({
		id: "Progress",
	});

const nextEpisode = {
	duration_seconds: z.number().int().nullable().meta({
		description: "How long the episode runs, in seconds; null for one not started.",
	}),
	episode: z.number().int().meta({
		description: "The episode's number in the series, from 1.",
	}),
	position_seconds: z.number().int().meta({
		description: "Where to resume the episode, in seconds; 0 for one not started.",
	}),
};

export const NextEpisodeSchema = z.object(nextEpisode).meta({
	id: "NextEpisode",
});

export const ContinueWatchingSchema = z
	.object({
		series: CardSchema,
		...nextEpisode,
	})
	.meta({
		id: "ContinueWatching",
	});

export const WatchlistStatusSchema = z
	.enum(["watching", "plan_to_watch", "completed", "dropped"])
	.meta({
		description:
			"Where the profile is with a title on its watchlist. The profile picks it, and playing an episode moves it on: playing any part of an episode makes the title `watching`, and finishing every episode of a title that has finished airing, in any order, makes it `completed`; on a rewatch, finishing the last one does. Either adds a title that was not listed. A title whose episodes were all finished before it finished airing becomes `completed` then. A `completed` title stays completed until another episode of it comes out, which makes it `watching` again for a profile that finished all the others, and a `dropped` one is picked back up only when an episode is finished. Marking episodes unwatched until none is watched makes a `completed` or `watching` title `plan_to_watch`, or `watching` while part of an episode is still played.",
		id: "WatchlistStatus",
	});

export const RatingSchema = z
	.object({
		rating: z.number().int().min(1).max(5).nullable().meta({
			description:
				"The stars, 1 to 5, the profile gave the title, or null when it has not rated it.",
			example: 4,
		}),
	})
	.meta({
		id: "Rating",
	});

export const WatchlistEntrySchema = z
	.object({
		added_at: z.string().meta({
			description: "When the title was put on the watchlist, as an ISO 8601 timestamp.",
			example: "2026-10-01T18:00:00.000Z",
		}),
		series: CardSchema,
		status: WatchlistStatusSchema,
		updated_at: z.string().meta({
			description: "When its status last changed, as an ISO 8601 timestamp.",
			example: "2026-10-01T18:00:00.000Z",
		}),
	})
	.meta({
		id: "WatchlistEntry",
	});

export const StatusEntrySchema = z
	.object({
		series_id: z.string().meta({
			description: "The title's ID.",
		}),
		status: WatchlistStatusSchema,
	})
	.meta({
		id: "WatchlistStatusEntry",
	});

export const ListSchema = z
	.object({
		id: z.string().meta({
			example: "7HTQ2LMXB",
		}),
		name: z.string().meta({
			example: "Tear breakers",
		}),
		series_ids: z.array(z.string()).meta({
			description:
				"The IDs of the titles in the list that are on the profile's watchlist, the one added last first.",
			example: ["GYZJ43JMR"],
		}),
	})
	.meta({
		description: "Titles of the profile's watchlist it grouped under a name.",
		id: "List",
	});

export const ListInputSchema = z
	.object({
		name: z.string().trim().min(1).max(40).meta({
			description: "Unique among the profile's lists, ignoring case.",
			example: "Tear breakers",
		}),
		series_id: z.string().optional().meta({
			description: "A title to put in the new list, as `addToList` does.",
			example: "GYZJ43JMR",
		}),
	})
	.meta({
		id: "ListInput",
	});

export const SeriesProgressSchema = z
	.object({
		episodes: z.array(ProgressSchema).meta({
			description:
				"The progress in every episode the title lists that the profile played, the most recently played first: in the rewatch it is in the middle of, if any, else in its first viewing.",
		}),
		finished: z.boolean().meta({
			description:
				"Whether the profile finished every episode the title lists in its first viewing, and is not rewatching it.",
		}),
		next: NextEpisodeSchema.nullable().meta({
			description:
				"The episode to play next, as `listContinueWatching` picks it. After the last episode that is out, it is the first one the profile skipped, unless it marked the title `completed`. Null when the profile played none of the title, or has nothing left to watch.",
		}),
		rewatch_started_at: z.string().nullable().meta({
			description:
				"When the profile started watching the title again from the start (see `startRewatch`), as an ISO 8601 timestamp; null when it is not.",
			example: "2026-10-03T18:00:00.000Z",
		}),
	})
	.meta({
		id: "SeriesProgress",
	});

export const NotificationSchema = z
	.object({
		episode_title: z.string().nullable().meta({
			description: "The title of `last_episode`; null when the profile hides spoilers.",
		}),
		first_episode: z.number().int().nullable().meta({
			description: "The first episode that came out, or was dubbed, from 1; null for `announced`.",
		}),
		id: z.string().meta({
			description: "Stable for as long as the notification is listed.",
			example: "EWBMBNIV4:13",
		}),
		kind: z.enum(["announced", "premiere", "episodes", "dub"]).meta({
			description:
				"`announced` when a sequel or prequel of a followed title was announced and has not started; `premiere` when the title's first episode came out; `episodes` when a title that was out already gained episodes; `dub` when episodes that were out already were dubbed in English.",
		}),
		last_episode: z.number().int().nullable().meta({
			description:
				"The last such episode; the same as `first_episode` when there was one; null for `announced`.",
		}),
		message: z.string().meta({
			description: "What came out, as a sentence to show under the title.",
			example:
				"Episode 13 is now available to watch. You can find it in the episode list on the season's page.",
		}),
		released_at: z.string().meta({
			description:
				"When it came out, or for `announced` when Sora first stored the announced title, as an ISO 8601 timestamp.",
			example: "2026-10-04T13:30:00.000Z",
		}),
		series: CardSchema,
		still_url: z.string().nullable().meta({
			description:
				"The stored still of `last_episode`, or of the first episode for a premiere; null when it has none, for `announced`, and when the profile hides spoilers. A film's is its `series.backdrop_url` when it has one.",
		}),
		unread: z.boolean().meta({
			description: "Whether the profile has not marked it read.",
		}),
	})
	.meta({
		id: "Notification",
	});

export const PlaybackChangesSchema = z
	.object({
		audio: LanguageSchema.nullable().optional(),
		auto_skip: z.boolean().optional(),
		autoplay_next: z.boolean().optional(),
		quality: z.number().int().positive().nullable().optional(),
		subtitle_style: SubtitleStyleSchema.partial().nullable().optional().meta({
			description:
				"Changes the parts of the subtitle style given, leaving the rest as they are; `null` puts every part back to its default.",
		}),
		subtitles: SubtitlePreferencesSchema.optional().meta({
			description: "Changes the subtitles of the audio given, leaving the other's as they are.",
		}),
	})
	.meta({
		example: {
			subtitles: {
				dub: null,
			},
		},
		id: "PlaybackPreferencesUpdate",
	});

export const ProfilePreferencesSchema = z
	.object({
		hide_spoilers: z.boolean().meta({
			description:
				"Whether episodes the profile has not watched hide their picture, title and summary in episode lists.",
		}),
		notifications: z
			.object({
				dubs: z.boolean().meta({
					description: "Whether a dub coming out is a notification.",
				}),
				episodes: z.boolean().meta({
					description: "Whether new episodes are notifications.",
				}),
				premieres: z.boolean().meta({
					description: "Whether a season or film being announced or premiering is a notification.",
				}),
			})
			.meta({
				description:
					"Which releases of titles the profile follows are notifications. All off mutes them.",
			}),
	})
	.meta({
		id: "ProfilePreferences",
	});

export const ProfileChangesSchema = z
	.object({
		hide_spoilers: z.boolean().optional(),
		notifications: ProfilePreferencesSchema.shape.notifications.partial().optional().meta({
			description: "Changes the kinds given, leaving the others as they are.",
		}),
	})
	.meta({
		id: "ProfilePreferencesUpdate",
	});

export const ProgressInputSchema = z
	.object({
		duration_seconds: z.number().int().positive(),
		finished: z.boolean().meta({
			description:
				"Whether the episode is over where the profile stopped: it played to the end, or only its credits are left. The player judges, since it knows where the credits are.",
		}),
		position_seconds: z.number().int().nonnegative(),
	})
	.meta({
		example: {
			duration_seconds: 1420,
			finished: false,
			position_seconds: 754,
		},
		id: "ProgressInput",
	});

export type ProfilePreferences = z.infer<typeof ProfilePreferencesSchema>;

export type ProfilePreferencesUpdate = z.input<typeof ProfileChangesSchema>;

export type PlaybackPreferencesUpdate = z.input<typeof PlaybackChangesSchema>;

export type ProgressInput = z.input<typeof ProgressInputSchema>;

export type SubtitleChoice = z.infer<typeof SubtitleChoiceSchema>;

export type SubtitleStyle = z.infer<typeof SubtitleStyleSchema>;

export type PlaybackPreferences = z.infer<typeof PlaybackPreferencesSchema>;

export type Progress = z.infer<typeof ProgressSchema>;

export type NextEpisode = z.infer<typeof NextEpisodeSchema>;

export type ContinueWatching = z.infer<typeof ContinueWatchingSchema>;

export type WatchlistStatus = z.infer<typeof WatchlistStatusSchema>;

export type Rating = z.infer<typeof RatingSchema>;

export type WatchlistEntry = z.infer<typeof WatchlistEntrySchema>;

export type WatchlistStatusEntry = z.infer<typeof StatusEntrySchema>;

export type List = z.infer<typeof ListSchema>;

export type ListInput = z.infer<typeof ListInputSchema>;

export type SeriesProgress = z.infer<typeof SeriesProgressSchema>;

export type Notification = z.infer<typeof NotificationSchema>;
