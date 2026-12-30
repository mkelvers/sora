import { z } from "zod";

import { LanguageSchema } from "./series";

export const LocaleSchema = z.string().min(1).meta({
	description: "BCP 47 language tag.",
	example: "en",
});

export const SkipSegmentSchema = z
	.object({
		end: z.number().positive().meta({
			description: "Seconds from the start of the stream; always after `start`.",
		}),
		kind: z.enum(["opening", "ending"]),
		start: z.number().nonnegative().meta({
			description: "Seconds from the start of the stream.",
		}),
	})
	.meta({
		id: "SkipSegment",
	});

/** One way to play an episode. */
export const StreamSourceSchema = z.object({
	format: z.enum(["hls", "mp4"]),
	quality: z.enum(["auto", "1080p", "720p", "480p", "360p"]),
	url: z.url().meta({
		description:
			"The stream through Sora's proxy; hand it to the player as is. Expires with the playback.",
	}),
});

export const SubtitleTrackSchema = z.object({
	default: z.boolean().meta({
		description:
			"Whether a player shows this track from the start: the first English track, which carries the most of what is said. On a sub that is dialogue before captions before signs before AI-made tracks; on a dub, captions before dialogue before AI-made tracks before signs, since a dub's captions write down its own speech, with the sub's English after its own dialogue. None for raw or a hardsub, which has no English track.",
	}),
	format: z.enum(["vtt", "srt", "ass"]).nullable(),
	generated: z.boolean().meta({
		description:
			"Whether AI made the track, such as by transcribing the audio, rather than a person. Its label then ends in `AI`, as in `English (AI)`.",
	}),
	kind: z.enum(["dialogue", "signs", "captions"]).nullable().meta({
		description:
			"What the track carries, worked out from its name and its cues: `dialogue` is what the characters say, `signs` is text shown on screen and forced subtitles, and `captions` is dialogue with descriptions of sound. Null when that is not clear, in which case a menu should show the track as plain subtitles.",
	}),
	label: z.string().meta({
		description:
			"The language's English name, with the track's kind unless it is dialogue, `AI` when AI made it, and `Translation` on a dub when it is the sub's, for a subtitle menu.",
		example: "English (CC)",
	}),
	language: z.string().meta({
		description: "BCP 47 language tag.",
		example: "en",
	}),
	script: z
		.object({
			fonts: z.url().meta({
				description:
					"JSON `{ complete: boolean, fonts: string[] }`: the font files the script uses, each relative to this URL, and whether they cover every font it names. Expires with the playback.",
			}),
			url: z.url().meta({
				description:
					"The ASS script through Sora's proxy, timed to these sources. Expires with the playback.",
			}),
		})
		.nullable()
		.meta({
			description:
				"The track's original ASS script, with its own fonts, colours and placement, when the provider ships one; `url` is then a WebVTT copy that lost them. Null for a track with no script.",
		}),
	url: z.url().meta({
		description:
			"The subtitle file through Sora's proxy; hand it to the player as is. Expires with the playback.",
	}),
	variant: z.string().min(1).max(80).optional().meta({
		description:
			"Distinguishes tracks with the same language and kind without using an expiring URL.",
	}),
});

export const MediaSchema = z
	.object({
		audio: LanguageSchema,
		hardsub: z.boolean().meta({
			description:
				"Whether the English subtitles are burned into the picture rather than served as a track, so they cannot be styled or turned off; `subtitles` then holds other languages only, if any. A sub with an English track is served when any provider has one. Always false for dub and raw.",
		}),
		label: z.string().meta({
			description: "The audio's name, for an audio menu.",
			example: "Dub",
		}),
		locale: LocaleSchema.nullable().meta({
			description:
				"Language of the dub's audio or of the sub's default subtitles: always `en`, since Sora serves English. Null for raw, which keeps the original audio and has no subtitles.",
		}),
		provider: z.string().meta({
			description: "The provider that serves this version.",
		}),
		skip_segments: z.array(SkipSegmentSchema).meta({
			description:
				"Opening and ending, in playback order, as the provider's player ships them. Timed against these sources: a dub can be cut differently from its sub. Empty when the provider reports none.",
		}),
		sources: z.array(StreamSourceSchema).meta({
			description: "Ordered best first.",
		}),
		subtitles: z.array(SubtitleTrackSchema),
	})
	.meta({
		id: "PlaybackMedia",
	});

export type SkipSegment = z.infer<typeof SkipSegmentSchema>;

export type PlaybackSource = z.infer<typeof StreamSourceSchema>;

export type PlaybackSubtitle = z.infer<typeof SubtitleTrackSchema>;

export type PlaybackMedia = z.infer<typeof MediaSchema>;
