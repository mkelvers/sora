import { z } from "zod";

import { ListInputSchema, WatchlistStatusSchema } from "./library";

const LegacyExportSchema = z
	.object({
		exported_at: z.string().meta({
			description: "When the file was made, as an ISO 8601 timestamp.",
		}),
		format: z.literal("sora-library"),
		history: z
			.array(
				z.object({
					anilist_id: z.number().int().positive(),
					duration_seconds: z.number().int().nonnegative(),
					episode: z.number().int().positive(),
					finished: z.boolean(),
					position_seconds: z.number().int().nonnegative(),
					rewatch: z.boolean(),
					watched_at: z.string(),
				}),
			)
			.max(200_000)
			.meta({
				description: "Every episode the profile played, by AniList entry.",
			}),
		version: z.literal(1),
		watchlist: z
			.array(
				z.object({
					added_at: z.string(),
					anilist_id: z.number().int().positive(),
					changed_at: z.string().optional().meta({
						description:
							"When the status last changed, which orders the watchlist. Files from before it existed lack it; an import then uses `added_at`.",
					}),
					status: WatchlistStatusSchema,
					title: z.string().meta({
						description: "For reading the file; an import goes by `anilist_id`.",
					}),
				}),
			)
			// The most titles one file may hold, so no request is unbounded.
			.max(20_000)
			.meta({
				description: "Every title on the profile's watchlist, by AniList entry.",
			}),
	})
	.meta({
		description:
			"A profile's watchlist and history, by AniList ID so it can move between Sora installs.",
		id: "LegacyLibraryExport",
	});

// Fields come out in the order they are declared here: what the title is, what the person did with
// it, then the show's details, and the longest part last.
export const ExportDocumentSchema = z
	.object({
		exported_at: z.iso.datetime(),
		format: z.literal("sora-library"),
		version: z.literal(3),
	})
	.extend({
		lists: z.array(ListInputSchema.shape.name).max(1000).meta({
			description: "The profile's own lists, empty ones too, the oldest first.",
		}),
		taste_by_genre: z
			.array(
				z
					.object({
						genre: z.string(),
					})
					.extend({
						completed: z.number().int().nonnegative(),
						dropped: z.number().int().nonnegative(),
						my_average_rating_out_of_5: z.number().min(1).max(5).nullable().meta({
							description: "Null when the profile rated none of them.",
						}),
						titles: z.number().int().nonnegative(),
					}),
			)
			.meta({
				description: "Counted from `titles`, the genre with the most titles first.",
			}),
	})
	.extend({
		titles: z
			.array(
				z
					.object({
						title: z.string(),
					})
					.extend({
						anilist_id: z.number().int().positive(),
						lists: z.array(ListInputSchema.shape.name).max(1000).meta({
							description: "The profile's own lists the title is in, by name.",
						}),
						my_rating_out_of_5: z.number().int().min(1).max(5).nullable().meta({
							description: "Null when the profile has not rated it.",
						}),
						status: WatchlistStatusSchema.nullable().meta({
							description: "Null when the title is not on the watchlist.",
						}),
					})
					.extend({
						added_at: z.iso.datetime().nullable(),
						episodes_total: z.number().int().nullable(),
						episodes_watched: z.number().int().nonnegative().meta({
							description: "Episodes finished in the first viewing, not counting a rewatch.",
						}),
						rated_at: z.iso.datetime().nullable(),
						rewatch_started_at: z.iso.datetime().nullable().meta({
							description: "Null when the profile is not in the middle of a rewatch.",
						}),
						status_changed_at: z.iso.datetime().nullable(),
					})
					.extend({
						anilist_score_out_of_100: z.number().int().nullable().meta({
							description: "What AniList's users think of it, not the profile.",
						}),
						based_on: z.string().nullable(),
						english_title: z.string().nullable(),
						format: z.string().nullable(),
						genres: z.array(z.string()),
						japanese_title: z.string().nullable(),
						minutes_per_episode: z.number().int().nullable(),
						romaji_title: z.string().nullable(),
						studios: z.array(z.string()),
						synopsis: z.string().nullable(),
						tags: z.array(z.string()).meta({
							description: "The tags that clearly apply, the strongest first, without spoilers.",
						}),
						year: z.number().int().nullable(),
					})
					.extend({
						episodes: z
							.array(
								z.object({
									episode: z.number().int().positive(),
									finished: z.boolean(),
									last_watched_at: z.iso.datetime(),
									length_seconds: z.number().int().nonnegative(),
									rewatch: z.boolean().meta({
										description: "Whether this is from the rewatch the person is in the middle of.",
									}),
									stopped_at_seconds: z.number().int().nonnegative(),
								}),
							)
							.max(20_000),
					}),
			)
			.max(20_000),
	})
	.meta({
		description:
			"Everything a profile keeps about each title, in one entry per title, by AniList ID so it can move between Sora installs. An import reads the profile's own data; the show's details and `taste_by_genre` are for whoever reads the file.",
		id: "LibraryExport",
	});

const ImportDocumentSchema = z.discriminatedUnion("version", [
	LegacyExportSchema,
	LegacyExportSchema.extend({
		ratings: z
			.array(
				z.object({
					anilist_id: z.number().int().positive(),
					rated_at: z.iso.datetime(),
					rating: z.number().int().min(1).max(5),
				}),
			)
			.max(20_000),
		titles: z
			.array(
				z.object({
					anilist_id: z.number().int().positive(),
					title: z.string(),
				}),
			)
			.max(20_000),
		version: z.literal(2),
	}).meta({
		description:
			"The file Sora exported before version 3, which kept a title's status, ratings and episodes apart. Its show details and taste summary are ignored.",
		id: "RatedLibraryExport",
	}),
	ExportDocumentSchema,
]);

const ImportSourceSchema = z.enum(["anilist_account", "myanimelist_account"]);

export const ImportAuthorizationSchema = z
	.object({
		code: z.string().min(1).max(4000).meta({
			description: "The one-time code the site gave back after the person agreed.",
		}),
		code_verifier: z.string().min(43).max(128).meta({
			description:
				"The secret the person's browser made when it started connecting, sent to prove it is the same browser.",
		}),
		redirect_uri: z.url().meta({
			description:
				"The address the site sent them back to; it must be the one they were sent from.",
		}),
	})
	.meta({
		id: "ImportAuthorization",
	});

export const ImportOptionsSchema = z
	.object({
		anilist_account: z.boolean().meta({
			description: "Whether people can connect an AniList account to import from.",
		}),
		myanimelist_account: z.boolean().meta({
			description: "Whether people can connect a MyAnimeList account to import from.",
		}),
	})
	.meta({
		id: "ImportOptions",
	});

export const AuthorizeRequestSchema = z
	.object({
		code_challenge: z.string().min(43).max(128).meta({
			description:
				"For MyAnimeList, the `code_verifier` itself: it only supports the plain method.",
		}),
		redirect_uri: z.url(),
		source: ImportSourceSchema,
		state: z.string().min(8).max(200).meta({
			description: "Something only the person's browser knows, which the site sends back.",
		}),
	})
	.meta({
		id: "ImportAuthorizeRequest",
	});

export const AuthorizationUrlSchema = z
	.object({
		url: z.url().meta({
			description: "Where to send the person to agree.",
		}),
	})
	.meta({
		id: "ImportAuthorizationUrl",
	});

export const LibraryImportSchema = z
	.discriminatedUnion("source", [
		z.object({
			document: ImportDocumentSchema,
			source: z.literal("sora"),
		}),
		z.object({
			authorization: ImportAuthorizationSchema,
			source: z.literal("anilist_account"),
		}),
		z.object({
			authorization: ImportAuthorizationSchema,
			source: z.literal("myanimelist_account"),
		}),
		z.object({
			source: z.literal("anilist"),
			username: z.string().trim().min(1).max(100).meta({
				description: "An AniList user whose anime list is public.",
			}),
		}),
		z.object({
			source: z.literal("myanimelist"),
			xml: z.string().min(1).max(20_000_000).meta({
				description: "The text of the `animelist` XML file MyAnimeList exports, unzipped.",
			}),
		}),
	])
	.meta({
		id: "LibraryImport",
	});

export const ImportConnectionSchema = z
	.object({
		account_name: z.string().meta({
			description: "The account's name on the site.",
			example: "someone",
		}),
		connected_at: z.string().meta({
			description: "When it was connected, as an ISO 8601 timestamp.",
			example: "2026-11-01T10:00:00.000Z",
		}),
		source: ImportSourceSchema,
	})
	.meta({
		id: "ImportConnection",
	});

export const ImportUndoSchema = z
	.object({
		episodes_removed: z.number().int().meta({
			description: "Episodes taken off the history again.",
		}),
		list_titles_removed: z.number().int().nonnegative().meta({
			description: "Titles taken out of the profile's lists again.",
		}),
		lists_removed: z.number().int().nonnegative().meta({
			description:
				"Lists the import made, deleted again. One with other titles in it by now stays.",
		}),
		ratings_removed: z.number().int().nonnegative(),
		watchlist_removed: z.number().int().meta({
			description: "Titles taken off the watchlist again.",
		}),
	})
	.meta({
		id: "ImportUndo",
	});

export const ImportReportSchema = z
	.object({
		episodes_added: z.number().int().meta({
			description: "Episodes marked watched that were not before.",
		}),
		import_id: z.string().nullable().meta({
			description:
				"Names the import so `undoImport` can take back what it added. Null when it added nothing.",
		}),
		list_titles_added: z.number().int().nonnegative().meta({
			description: "Titles put in the profile's lists, new or not.",
		}),
		lists_added: z.number().int().nonnegative().meta({
			description: "Lists the profile did not have by that name.",
		}),
		not_in_sora: z
			.array(
				z.object({
					anilist_id: z.number().int().nullable().meta({
						description: "Null for a MyAnimeList title Sora cannot match to AniList yet.",
					}),
					title: z.string().nullable(),
				}),
			)
			.meta({
				description:
					"Titles Sora does not have yet, the first 50. They are queued to be added, so importing again later picks them up.",
			}),
		not_in_sora_count: z.number().int().meta({
			description: "How many titles Sora does not have yet, `not_in_sora` and beyond.",
		}),
		ratings_added: z.number().int().nonnegative(),
		watchlist_added: z.number().int().meta({
			description: "Titles put on the watchlist.",
		}),
		watchlist_kept: z.number().int().meta({
			description: "Titles already on the watchlist, left as they are.",
		}),
	})
	.meta({
		id: "LibraryImportReport",
	});

export type ImportAuthorization = z.infer<typeof ImportAuthorizationSchema>;

export type ImportConnection = z.infer<typeof ImportConnectionSchema>;

export type ImportUndo = z.infer<typeof ImportUndoSchema>;

export type ImportOptions = z.infer<typeof ImportOptionsSchema>;

export type LibraryExport = z.infer<typeof ExportDocumentSchema>;

export type ImportDocument = z.infer<typeof ImportDocumentSchema>;

export type LibraryImport = z.infer<typeof LibraryImportSchema>;

export type LibraryImportReport = z.infer<typeof ImportReportSchema>;
