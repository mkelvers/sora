import { setTimeout as sleep } from "node:timers/promises";

import { attempt, defined, second } from "@sora/shared";
import { AnikotoProvider } from "anime-sdk";
import type { HttpClient } from "anime-sdk";
import { z } from "zod";

import type { Anime } from "../../catalog/models/anime";
import type { ContentLanguage } from "../../models/series";
import { aniKotoCatalog } from "./anikoto-catalog";
import { Embed } from "./embed";
import type { ProviderEpisode, ProviderMatch, ProviderStream, StreamProvider } from "./provider";
import { rawEpisodeId, toEpisode } from "./sdk";
import type { ProviderTraits } from "./sdk";
import { Search } from "./search";

const siteUrl = "https://anikototv.to";

/** The languages AniKoto streams, in the order episode lists give them. */
const languageOrder = ["sub", "dub"] as const satisfies readonly ContentLanguage[];

/** One episode of AniKoto's episode list. */
interface ListedEpisode {
	languages: ContentLanguage[];
	isFiller: boolean;
	/** When AniKoto added the episode, or `null` when the list does not say. */
	addedAt: Date | null;
}

export class AniKoto implements StreamProvider {
	readonly locale: string;
	readonly listsLanguages: boolean;
	private readonly sdk: AnikotoProvider;
	private readonly http: HttpClient;

	constructor(http: HttpClient, traits: ProviderTraits) {
		this.http = http;
		this.sdk = new AnikotoProvider(http);
		this.locale = traits.locale;
		this.listsLanguages = traits.listsLanguages;
	}

	get id() {
		return this.sdk.id;
	}

	async findMedia(anime: Anime): Promise<ProviderMatch | null> {
		const match = await new Search(anime).find(this.http);

		return (
			match && {
				episodeOffset: match.episodeOffset,
				matchedTitle: match.title,
				mediaId: match.anikotoId,
				method: match.method,
			}
		);
	}

	async listEpisodes(mediaId: string): Promise<ProviderEpisode[]> {
		const [units, { data, error }] = await Promise.all([
			this.sdk.fetchContentUnits(`${this.id}:${mediaId}`),
			attempt(this.episodes(mediaId)),
		]);

		if (error) {
			console.warn(`AniKoto's episode list for ${mediaId} could not be read: ${error.message}`);
		}

		return units.map((unit) => {
			const episode = toEpisode(unit);
			const entry = data?.get(unit.number);

			if (!entry) {
				return {
					...episode,
					isFiller: null,
				};
			}

			const languages = new Set([...(episode.languages ?? []), ...entry.languages]);

			return {
				...episode,
				addedAt: entry.addedAt,
				isFiller: entry.isFiller,
				languages: languageOrder.filter((language) => languages.has(language)),
			};
		});
	}

	async resolveStream(episodeId: string, language: ContentLanguage): Promise<ProviderStream> {
		/** MegaPlay checks that its player is embedded by AniKoto. */
		const embedReferer = `${siteUrl}/`;

		/**
		 * The players behind AniKoto's servers Vidstream-1, VidPlay and Vidstream-2, in the order
		 * they are tried. Each names another host for the same files. Its HD-2 is left out: that
		 * host's certificate expired in September 2026.
		 */
		const players = [
			"https://megaplay.buzz/videojs/stream",
			"https://vidtube.site/stream",
			"https://megaplay.buzz/stream",
		];

		/** How long the other servers may take once one has answered. */
		const graceMs = 1.5 * second;

		const asked = players.map((player) =>
			new Embed(
				this.http,
				`${player}/s-2/${rawEpisodeId(this.id, episodeId)}/${language}`,
				embedReferer,
				language,
			).stream(),
		);

		const { error } = await attempt(Promise.any(asked));

		if (error) {
			// Every server failed, so the first one's reason stands for them all.
			return await defined(asked[0]);
		}

		const grace = sleep(graceMs, null);

		const answers = await Promise.all(
			asked.map(async (stream) => {
				const answer = await Promise.race([attempt(stream), grace]);

				return answer?.data ?? null;
			}),
		);

		const [stream, ...others] = answers.filter((answer) => answer !== null);
		const { skipSegments, videos } = defined(stream);
		const spares = others.flatMap((other) => other.videos.map((video) => video.url));

		// Often only one server names a track's ASS script, while each names the same WebVTT copy of
		// it on its own host.
		const scripts = new Map(
			others
				.flatMap((other) => other.videos.flatMap((video) => video.subtitles))
				.filter((track) => track.script)
				.map((track) => [URL.parse(track.url)?.pathname, track.script]),
		);

		return {
			skipSegments,
			videos: videos.map((video) => ({
				...video,
				subtitles: video.subtitles.map((track) => ({
					...track,
					script: track.script ?? scripts.get(URL.parse(track.url)?.pathname),
				})),
				// Another path would be another encode, whose segments do not fit this one.
				mirrors: spares.filter((url) => new URL(url).pathname === new URL(video.url).pathname),
			})),
		};
	}

	async syncCatalog(options: { full: boolean }) {
		const { pages, stored } = await aniKotoCatalog.sync(this.http, options);

		return `Synced ${stored} AniKoto series from ${pages} catalogue pages`;
	}

	private async episodes(mediaId: string): Promise<Map<number, ListedEpisode>> {
		/** AniKoto's episode list, as its watch page loads it: HTML in a JSON envelope. */
		const ResponseSchema = z.object({
			result: z.string(),
		});

		const response = await this.http.get(
			`${siteUrl}/ajax/episode/list/${encodeURIComponent(mediaId)}`,
			{
				headers: {
					"X-Requested-With": "XMLHttpRequest",
				},
			},
		);

		const { result } = ResponseSchema.parse(await response.json());

		const links = result.match(/<a\b[^>]*\bdata-num="[^"]*"[^>]*>/gu) ?? [];

		if (links.length === 0) {
			throw new Error("AniKoto's episode list has no episodes");
		}

		const episodes = new Map<number, ListedEpisode>();

		for (const link of links) {
			const number = Number(/\bdata-num="(?<number>[^"]*)"/u.exec(link)?.[1]);

			if (!Number.isFinite(number)) {
				continue;
			}

			const classes = /\bclass="(?<classes>[^"]*)"/u.exec(link)?.[1]?.split(/\s+/u) ?? [];
			const addedSeconds = Number(/\bdata-timestamp="(?<seconds>\d+)"/u.exec(link)?.[1]);

			let addedAt: Date | null = null;

			if (addedSeconds > 0) {
				addedAt = new Date(addedSeconds * 1000);
			}

			episodes.set(number, {
				addedAt,
				isFiller: classes.includes("filler"),
				languages: languageOrder.filter((language) =>
					new RegExp(`\\bdata-${language}="1"`, "u").test(link),
				),
			});
		}

		return episodes;
	}
}
