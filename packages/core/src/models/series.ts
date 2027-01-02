import { z } from "zod";

export const StatusSchema = z.enum([
	"FINISHED",
	"RELEASING",
	"NOT_YET_RELEASED",
	"CANCELLED",
	"HIATUS",
]);

/** Dubbed audio, the original audio with subtitles (sub), or the original audio alone (raw). */
export const LanguageSchema = z.enum(["dub", "sub", "raw"]);

export const FormatSchema = z.enum(["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA", "MUSIC"]);

/** What a title adapts, as AniList lists it. */
export const SourceSchema = z.enum([
	"ANIME",
	"COMIC",
	"DOUJINSHI",
	"GAME",
	"LIGHT_NOVEL",
	"LIVE_ACTION",
	"MANGA",
	"MULTIMEDIA_PROJECT",
	"NOVEL",
	"ORIGINAL",
	"OTHER",
	"PICTURE_BOOK",
	"VIDEO_GAME",
	"VISUAL_NOVEL",
	"WEB_NOVEL",
]);

export const CardSchema = z
	.object({
		audio: z.array(LanguageSchema).meta({
			description:
				"The audio any of its episodes can be watched with, dub before sub before raw. Empty when nothing streams it, or while Sora has not looked it up on providers yet.",
		}),
		backdrop_url: z.string().nullable().meta({
			description:
				"TMDB's backdrop of the show or film, which the seasons of a show share, or AniList's banner when TMDB has none. A season TMDB does not list yet has that of the show it continues.",
		}),
		details: z.string().meta({
			description:
				"Its year, format, and whether it is airing or upcoming, in words, as a line under its title.",
			example: "2021 · Series · Airing",
		}),
		episode_count: z.number().int().meta({
			description: "How many episodes it lists, as `listEpisodes` lists them.",
		}),
		format: FormatSchema.nullable().meta({
			description: "What AniList lists the entry as, such as a TV season, a film, or an OVA.",
		}),
		genres: z.array(z.string()).meta({
			description: "AniList's genres.",
		}),
		id: z.string().meta({
			example: "GYZJ43JMR",
		}),
		kind: z.enum(["tv", "movie", "standalone"]).meta({
			description:
				"How TMDB lists the entry: in a show (`tv`), as a film (`movie`), or not at all (`standalone`).",
		}),
		logo_offset_x: z.number().meta({
			description:
				"How far right to move the logo from its usual place on the series page, in widths of its hero.",
			example: 0,
		}),
		logo_offset_y: z.number().meta({
			description:
				"How far down to move the logo from its usual place on the series page, in widths of its hero.",
			example: 0,
		}),
		logo_scale: z.number().meta({
			description: "How large to draw the logo, relative to its usual size: 1 is as usual.",
			example: 1,
		}),
		logo_url: z.string().nullable().meta({
			description:
				"TMDB's logo of the show or film. A season TMDB does not list yet has that of the show it continues.",
		}),
		overview: z.string().nullable(),
		poster_url: z.string().nullable().meta({
			description: "AniList's cover of the entry.",
		}),
		score: z.number().nullable().meta({
			description: "AniList's weighted score, 0–100.",
		}),
		status: StatusSchema.nullable(),
		title: z.string().meta({
			description:
				"The title it is shown under everywhere, which names its season: AniList's English title, else a synonym confirmed to be its English name, else AniList's romaji title.",
			example: "That Time I Got Reincarnated as a Slime Season 2",
		}),
		year: z.number().int().nullable().meta({
			example: 2021,
		}),
	})
	.meta({
		id: "SeriesCard",
	});

export const AnimeTagSchema = z.object({
	name: z.string(),
	rank: z.number().nullable(),
	spoiler: z.boolean(),
});

/** One title of a franchise as a series page lists it. */
export const FranchisePartSchema = z.object({
	card: CardSchema.meta({
		description:
			"The full title and metadata used by catalog posters, including artwork, audio, rating, and synopsis.",
	}),
	episode_count: z.number().int().meta({
		description: "How many of its episodes can be watched.",
	}),
	format: FormatSchema.nullable(),
	next_series_id: z.string().nullable().meta({
		description:
			"An unambiguous available direct story sequel, or null. Never an alternative, recap, or inferred sequel based on a title's name.",
	}),
	role: z.enum(["season", "special", "extra", "spin_off", "alternative"]).meta({
		description:
			"`season`: main story entries, including sequel films and longer specials. `special`: a short special or OVA that continues a season and is watched as part of it, named by `season_id`. `extra`: films, OVAs, and specials that sit inside the story or are worth watching on their own. `spin_off`: stories of their own that share the world or characters, and TV or web series of more than two episodes beside the story, such as Naruto's Rock Lee & His Ninja Pals. `alternative`: another adaptation or recap, listed when explicitly selected, and the first title of a remake of the story or of the original it remakes, such as Ranma ½ (2024) and Ranma ½ (1989), which are shows of their own.",
	}),
	season_id: z.string().nullable().meta({
		description: "For a `special`, the season it belongs to; otherwise null.",
	}),
	series_id: z.string(),
	title: z.string().meta({
		description:
			"The title without the franchise's name, such as `Season 2`, `OAD`, or `Tears of the Azure Sea`; the first season is `Season 1`. A title not named after the franchise keeps its whole title.",
		example: "Season 2",
	}),
});

export const DetailSchema = CardSchema.extend({
	audio_languages: z.array(z.string()).meta({
		description:
			"The languages `audio` is in, by English name: the original's for a sub or raw, then English for a dub.",
		example: ["Japanese", "English"],
	}),
	awards: z.array(z.string()).meta({
		description:
			"Awards the show or film won or was nominated for, as Wikidata lists them through TMDB's link, latest first. Empty until Sora has fetched them.",
		example: ["2023 Crunchyroll Anime Awards Winner", "2014 Seiyu Awards Winner"],
	}),
	backdrop_edges: z
		.object({
			left: z.string().meta({
				example: "#1b2330",
			}),
			right: z.string().meta({
				example: "#0d1118",
			}),
		})
		.nullable()
		.meta({
			description:
				"The backdrop's average colour down its left and right edges, as `#rrggbb`, to fill the space beside it when it is shown whole. Null without a backdrop, or until Sora has measured it.",
		}),
	content_rating: z
		.object({
			age: z.string().nullable().meta({
				description:
					"Who it is for: MyAnimeList's age rating, else TMDB's US certification, as an age.",
				example: "17+",
			}),
			descriptors: z.array(z.string()).meta({
				description:
					"What it warns of, from the rating and from AniList's tags that apply strongly, by name.",
				example: ["Gore", "Profanity", "Violence"],
			}),
		})
		.nullable()
		.meta({
			description: "Its content advisory; null when nothing is known.",
		}),
	credit: z.string().nullable().meta({
		description:
			"A copyright line in the pattern anime carry: who created the original work, its publisher, and the production committee. Assembled from AniList's credits, not the rights holders' own notice.",
		example: "© Hajime Isayama, Kodansha/“Attack on Titan” Production Committee",
	}),
	current_award: z.string().nullable().meta({
		description:
			"The award it won this year, else the one it is nominated for, to show with its title; null when this year has none.",
		example: "2026 Crunchyroll Anime Awards Winner",
	}),
	next_episode: z
		.object({
			airing_at: z.string(),
			number: z.number().int(),
		})
		.nullable()
		.meta({
			description:
				"The next episode to air, or null when none is announced. An episode out ahead of its broadcast is listed instead, and not announced.",
		}),
	related: z.array(FranchisePartSchema).meta({
		description:
			"Other released stories in the franchise: the first title of each remake or original of this story first, then spin-offs, then extras, each in release order. Other alternatives, summaries, and compilations are omitted.",
	}),
	score_count: z.number().int().nullable().meta({
		description:
			"How many AniList users have scored it, behind `score`. Null until Sora's search index has it.",
		example: 610_640,
	}),
	score_stars: z
		.array(z.number().int())
		.length(5)
		.nullable()
		.meta({
			description:
				"How many AniList users gave it each star, from one star to five, behind `score`. Null until Sora's search index has it.",
			example: [8120, 9300, 41_200, 168_000, 384_020],
		}),
	seasons: z.array(FranchisePartSchema).meta({
		description:
			"The franchise's main seasons and story continuations in prequel/sequel order, with this title first when it is an extra or alternative outside that continuity.",
	}),
	specials: z.array(FranchisePartSchema).meta({
		description:
			"The franchise's specials (see `role`) in story order, each naming the season it belongs to.",
	}),
	start_date: z.string().nullable().meta({
		description:
			"First release: `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`, as precise as AniList knows it.",
		example: "2018-10-02",
	}),
	studios: z.array(z.string()),
	subtitle_languages: z.array(z.string()).meta({
		description:
			"Every subtitle language any of its streams was seen with, by English name, English first. Empty until a stream of it has been looked at.",
		example: ["English", "Brazilian Portuguese", "Spanish"],
	}),
	synopsis: z.string().nullable().meta({
		description:
			"Its synopsis for its about section, one paragraph of about 90 words at most: AniList's, else `overview` when that says more.",
		example:
			"The adventure is over but life goes on for an elf mage just beginning to learn what living is all about.",
	}),
	tags: z.array(AnimeTagSchema).meta({
		description:
			"AniList's tags that apply strongly enough for `browseSeries` to find it by them, the strongest first. A `spoiler` tag gives away part of the story; `browseSeries` does not find it by that one.",
	}),
}).meta({
	id: "Series",
});

export const ImageTypeSchema = z.enum(["poster", "backdrop", "logo"]);

export const UpscaleStateSchema = z.enum(["queued", "upscaling", "done", "failed"]);

export const ImageSchema = z
	.object({
		height: z.number().int().meta({
			example: 2160,
		}),
		language: z.string().nullable().meta({
			description: "ISO 639-1 code of any text on the image; null when it has none.",
			example: "en",
		}),
		language_name: z.string().meta({
			description: "The language of any text on the image in English, or `Textless`.",
			example: "English",
		}),
		season_number: z.number().int().nullable().meta({
			description: "TMDB's number of the season a poster is for; null for the title's own.",
		}),
		type: ImageTypeSchema,
		upscale: UpscaleStateSchema.nullable().meta({
			description:
				"Where upscaling this backdrop stands (see `upscaleBackdrop`): `queued` while it waits for the upscales ahead of it, `upscaling` while it is being made, `done` when the upscaled one is listed too, and `failed` when it can be asked for again. Null when it was not asked for, and always for posters, logos, and upscaled backdrops.",
		}),
		upscaled: z.boolean().meta({
			description:
				"Whether this is a backdrop upscaled from another of the title's (see `upscaleBackdrop`), whose `url` is then relative to the web app's origin and has the original's language and votes.",
		}),
		url: z.string().meta({
			description:
				"The original size. Swap `/original/` for a TMDB size bucket, such as `/w780/`, for a smaller file. An upscaled backdrop has no other sizes.",
			example: "https://image.tmdb.org/t/p/original/rBOnrVlck7BIlGeWVlzYiZeg4l2.jpg",
		}),
		vote_average: z.number(),
		vote_count: z.number().int(),
		width: z.number().int().meta({
			example: 3840,
		}),
	})
	.meta({
		id: "SeriesImage",
	});

export const UpscaleBackdropSchema = z
	.object({
		url: z.url({
			protocol: /^https$/u,
		}),
	})
	.strict()
	.meta({
		description: "The backdrop to upscale, as `listImages` lists it.",
		example: {
			url: "https://image.tmdb.org/t/p/original/rBOnrVlck7BIlGeWVlzYiZeg4l2.jpg",
		},
		id: "UpscaleBackdrop",
	});

export const UpcomingSchema = z
	.object({
		returning: z.boolean().meta({
			description:
				"Whether what starts belongs to a franchise with something out already, such as a new season of a show, rather than being a new title. `series` is then the earliest title of the franchise that is out, the one to start catching up on.",
		}),
		series: CardSchema,
		start_date: z.string().meta({
			description: "When it starts, as `YYYY-MM-DD`.",
			example: "2026-10-03",
		}),
	})
	.meta({
		id: "UpcomingSeries",
	});

export const EpisodeSchema = z
	.object({
		air_date: z.string().nullable().meta({
			description: "YYYY-MM-DD, in the calendar of the country the episode aired in.",
			example: "2018-10-02",
		}),
		aired_at: z.string().nullable().meta({
			description:
				"ISO 8601 timestamp of when the episode came out, to show in the viewer's time zone: its broadcast, or when it could be watched, for an episode out before its broadcast. Null when it is not known, as for most older anime; air_date is then the only date known.",
			example: "2018-10-02T15:00:00.000Z",
		}),
		audio: z.array(LanguageSchema).nullable().meta({
			description:
				"The audio the episode can be watched with, dub before sub before raw: dubbed, the original with subtitles, or the original alone. Empty when nothing streams it, and null only when Sora could not look it up on providers yet: list the episodes again shortly.",
		}),
		filler: z.boolean().meta({
			description:
				"Whether the episode is filler: story the manga does not have. False when no provider says it is.",
		}),
		number: z.number().int(),
		overview: z.string().nullable(),
		runtime_minutes: z.number().int().nullable(),
		still_url: z.string().nullable(),
		title: z.string().nullable(),
	})
	.meta({
		id: "Episode",
	});

export const ScheduledEpisodeSchema = z
	.object({
		air_type: z.enum(["sub", "dub"]).meta({
			description:
				"Whether it comes out with English subtitles (`sub`) or dubbed in English (`dub`).",
		}),
		airing_at: z.string(),
		episode: z.number().int().meta({
			description: "The episode's number in the series, from 1.",
		}),
		series: CardSchema,
	})
	.meta({
		id: "ScheduledEpisode",
	});

export const CalendarReleaseSchema = z.object({
	audio: z.array(z.enum(["sub", "dub"])).meta({
		description: "Whether these episodes come out subbed, dubbed, or both at this time.",
	}),
	episodes: z.string().meta({
		description: "The episodes coming out, as runs of numbers.",
		example: "Episodes 3–5, 7",
	}),
	series: CardSchema,
});

export const CalendarSlotSchema = z.object({
	aired: z.boolean(),
	airing_at: z.string(),
	next: z.boolean().meta({
		description: "Whether it is the first time today that has yet to air.",
	}),
	releases: z.array(CalendarReleaseSchema).meta({
		description: "What comes out at this time, one entry per title and audio that share episodes.",
	}),
	time: z.string().meta({
		description: "When it airs on the 24-hour clock of the calendar's time zone.",
		example: "17:30",
	}),
});

export const CalendarDaySchema = z.object({
	count: z.number().int().meta({
		description: "How many episodes come out on the day, subbed and dubbed counted apart.",
	}),
	date: z.string().meta({
		example: "2026-10-05",
	}),
	label: z.string().meta({
		example: "Monday, October 5",
	}),
	month_day: z.string().meta({
		example: "October 5",
	}),
	name: z.string().meta({
		example: "Monday",
	}),
	number: z.number().int().meta({
		description: "The day of the month.",
		example: 5,
	}),
	short_name: z.string().meta({
		description: "`Today` for today, else the weekday's abbreviation.",
		example: "Mon",
	}),
	slots: z.array(CalendarSlotSchema),
	today: z.boolean(),
});

export const CalendarSchema = z
	.object({
		days: z.array(CalendarDaySchema),
		now: z.string().meta({
			description: "The time now on the 24-hour clock of the calendar's time zone.",
			example: "14:05",
		}),
		week: z.string().meta({
			description: "The week's dates, Monday to Sunday.",
			example: "Oct 5 – 11, 2026",
		}),
	})
	.meta({
		id: "Calendar",
	});

/** What part of a story a tag describes, as browsing groups tags. */
export const TagGroupSchema = z.enum(["demographic", "theme", "setting", "cast"]);

export const TagSchema = z
	.object({
		description: z.string().nullable().meta({
			description: "What the tag means, in AniList's words.",
			example: "Features characters being transported into an alternate world setting.",
		}),
		group: TagGroupSchema.meta({
			description:
				"`demographic`: who it is made for. `theme`: what it is about. `setting`: where and when it takes place. `cast`: who is in it.",
		}),
		name: z.string().meta({
			description: "Its name, as `browseSeries` takes it in `tags`.",
			example: "Isekai",
		}),
		section: z.string().meta({
			description: "The heading it sits under within its group.",
			example: "Fantasy",
		}),
		titles: z.number().int().meta({
			description:
				"How many AniList entries Sora can play carry it strongly enough to be found by it; a show's seasons count separately.",
			example: 412,
		}),
	})
	.meta({
		id: "Tag",
	});

export const AnimeSeasonSchema = z
	.object({
		season: z.enum(["WINTER", "SPRING", "SUMMER", "FALL"]),
		year: z.number().int().meta({
			example: 2026,
		}),
	})
	.meta({
		id: "AnimeSeason",
	});

export const ReleaseSchema = z
	.object({
		episode: z.number().int().meta({
			description: "The episode's number in the series, from 1.",
		}),
		period: z.enum(["Last 24 hours", "This past week", "Earlier"]).meta({
			description: "Which stretch of time it came out in, to group releases by.",
		}),
		released_ago: z.string().meta({
			description: "How long ago it came out, as of the request.",
			example: "3 hours ago",
		}),
		released_at: z.string().meta({
			description:
				"When the episode came out: when it aired, or its air date's midnight UTC when AniList has no airing time.",
			example: "2026-09-27T15:00:00.000Z",
		}),
		series: CardSchema,
	})
	.meta({
		id: "Release",
	});

/** A title a page found that is still being prepared; see `PageMeta.preparing_titles`. */
export const PreparingTitleSchema = z
	.object({
		anilist_id: z.number().int().meta({
			example: 143_653,
		}),
		format: FormatSchema.nullable(),
		position: z.number().int().nonnegative().meta({
			description:
				"Where among the page's cards, from 0, the title is expected once it is prepared.",
		}),
		title: z.string().meta({
			example: "Insomniacs After School",
		}),
		year: z.number().int().nullable().meta({
			example: 2023,
		}),
	})
	.meta({
		id: "PreparingTitle",
	});

export type ContentLanguage = z.infer<typeof LanguageSchema>;

export type AnimeTag = z.infer<typeof AnimeTagSchema>;

/**
 * The hosts artwork may be chosen from, which are those the catalogue's own
 * images come from: any other would let whoever picks artwork, which everyone
 * sees, make every viewer's browser contact a server of their choosing.
 */
export const artworkHosts = ["image.tmdb.org", "s4.anilist.co"];

const artworkImage = z.union([
	z
		.url({
			protocol: /^https$/u,
		})
		.max(2048)
		.refine((value) => URL.canParse(value) && artworkHosts.includes(new URL(value).hostname), {
			message: `The image must be on ${artworkHosts.join(" or ")}`,
		}),
	z.literal(false),
]);

/** An image to use for a title's artwork, or `null` to go back to the one Sora chose. */
const ArtworkUrlSchema = artworkImage.nullable().optional();

/** Shared bounds for artwork validation and the client's logo placement controls. */
export const logoPlacement = {
	offset: {
		max: 1,
		min: -1,
	},
	scale: {
		max: 2,
		min: 0.5,
	},
} as const;

const LogoOffsetSchema = z
	.number()
	.min(logoPlacement.offset.min)
	.max(logoPlacement.offset.max)
	.optional();

/**
 * Artwork to choose for a series. An HTTPS URL replaces the image, `false`
 * shows none, `null` goes back to the one Sora chose, and an omitted field
 * is left as it is. A TMDB image may be given at its original size, as
 * `listImages` lists it: it is saved at the largest size it is shown at.
 */
export const ArtworkChangesSchema = z
	.object({
		/**
		 * {@link ArtworkUrlSchema}, or where the web app serves an upscaled
		 * backdrop (see `upscaledBackdropUrl`), which a title may choose too, if
		 * the title has it.
		 */
		backdrop_url: z
			.union([
				artworkImage,
				z
					.string()
					.regex(
						/^\/api\/backdrops\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
					),
			])
			.nullable()
			.optional(),
		logo_offset_x: LogoOffsetSchema.meta({
			description: `How far right to move the logo from its usual place on the series page, in widths of its hero, from ${logoPlacement.offset.min} to ${logoPlacement.offset.max}.`,
		}),
		logo_offset_y: LogoOffsetSchema.meta({
			description: `How far down to move the logo from its usual place on the series page, in widths of its hero, from ${logoPlacement.offset.min} to ${logoPlacement.offset.max}.`,
		}),
		logo_scale: z
			.number()
			.min(logoPlacement.scale.min)
			.max(logoPlacement.scale.max)
			.optional()
			.meta({
				description: `How large to draw the logo, relative to its usual size: 1 is as usual, from ${logoPlacement.scale.min} to ${logoPlacement.scale.max}.`,
			}),
		logo_url: ArtworkUrlSchema,
		poster_url: ArtworkUrlSchema,
	})
	.strict()
	.meta({
		example: {
			backdrop_url: "https://image.tmdb.org/t/p/original/rBOnrVlck7BIlGeWVlzYiZeg4l2.jpg",
		},
		id: "ArtworkChanges",
	});

export type ArtworkChanges = z.input<typeof ArtworkChangesSchema>;

export type SeriesCard = z.infer<typeof CardSchema>;

export type FeaturedCard = z.infer<typeof FeaturedCardSchema>;

export type FranchisePart = z.infer<typeof FranchisePartSchema>;

export type Series = z.infer<typeof DetailSchema>;

export type ImageType = z.infer<typeof ImageTypeSchema>;

export type UpscaleState = z.infer<typeof UpscaleStateSchema>;

export type SeriesImage = z.infer<typeof ImageSchema>;

export const RecommendationRowSchema = z
	.object({
		id: z.string().meta({
			description: "Names the row, such as `highly-rated`; stable for the same reason.",
		}),
		series: z.array(CardSchema),
		title: z.string().meta({
			description: "What the row is, as a heading: why its titles are listed.",
			example: "Because you watched Frieren",
		}),
	})
	.meta({
		id: "RecommendationRow",
	});

export type UpcomingSeries = z.infer<typeof UpcomingSchema>;

export type Episode = z.infer<typeof EpisodeSchema>;

export type ScheduledEpisode = z.infer<typeof ScheduledEpisodeSchema>;

export type Calendar = z.infer<typeof CalendarSchema>;

export type Tag = z.infer<typeof TagSchema>;

export type AnimeSeason = z.infer<typeof AnimeSeasonSchema>;

export type Release = z.infer<typeof ReleaseSchema>;

export type PreparingTitle = z.infer<typeof PreparingTitleSchema>;

export type RecommendationRow = z.infer<typeof RecommendationRowSchema>;

export type Recommendations = RecommendationRow[];

export const FeaturedCardSchema = CardSchema.extend({
	start_id: z.string().meta({
		description:
			"The season to open for the profile: the one of the show it is watching, as `listContinueWatching` lists it, else the latest one that is `watching` on its watchlist, such as one it is caught up with, else the first one released that it has not completed, or the title itself when it has completed them all.",
	}),
	started: z.boolean().meta({
		description:
			"Whether the profile played any of that season. One that it started and `listContinueWatching` leaves out has nothing to play next, or was dismissed from there.",
	}),
}).meta({
	id: "FeaturedCard",
});
