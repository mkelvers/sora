import { second } from "@sora/shared";
import { z } from "zod";

import type { Anime } from "../../catalog/models/anime";

/** An opening or ending song of an anime, as AnimeThemes has it. */
export interface ThemeSong {
	kind: "opening" | "ending";
	/** Like `OP1` or `ED2`. */
	slug: string;
	/** The episodes it plays in, as AnimeThemes writes them, like `1-12, 14`; `null` when not given. */
	episodes: string | null;
	/** The song's audio, from its creditless video when there is one. */
	audioUrl: string;
}

export const fetchSongs = async (anilistId: number): Promise<ThemeSong[]> => {
	const requestTimeoutMs = 20 * second;

	const ResponseSchema = z.object({
		data: z.object({
			findAnimeByExternalSite: z.array(
				z.object({
					animethemes: z.array(
						z.object({
							animethemeentries: z.array(
								z.object({
									episodes: z.string().nullable(),
									version: z.number().nullable(),
									videos: z.object({
										nodes: z.array(
											z.object({
												audio: z
													.object({
														link: z.url(),
													})
													.nullable(),
												nc: z.boolean(),
											}),
										),
									}),
								}),
							),
							slug: z.string(),
							type: z.string().nullable(),
						}),
					),
				}),
			),
		}),
	});

	const query = `query ($id: [Int!]) {
  findAnimeByExternalSite(site: ANILIST, id: $id) {
    animethemes {
      type
      slug
      animethemeentries {
        episodes
        version
        videos { nodes { nc audio { link } } }
      }
    }
  }
}`;

	/** AnimeThemes' GraphQL API; its REST API is the one that goes down. */
	const endpoint = "https://graphql.animethemes.moe/";

	const response = await fetch(endpoint, {
		body: JSON.stringify({
			query,
			variables: {
				id: [anilistId],
			},
		}),
		headers: {
			"Content-Type": "application/json",
			"User-Agent": "Sora",
		},
		method: "POST",
		signal: AbortSignal.timeout(requestTimeoutMs),
	});

	if (!response.ok) {
		throw new Error(`AnimeThemes answered ${response.status}`);
	}

	const body = ResponseSchema.parse(await response.json());
	const songs: ThemeSong[] = [];

	for (const anime of body.data.findAnimeByExternalSite) {
		for (const theme of anime.animethemes) {
			if (theme.type !== "OP" && theme.type !== "ED") {
				continue;
			}

			for (const entry of theme.animethemeentries) {
				const videos = entry.videos.nodes;
				const audio = (videos.find((video) => video.nc) ?? videos[0])?.audio;

				if (!audio || songs.some((song) => song.audioUrl === audio.link)) {
					continue;
				}

				let kind: ThemeSong["kind"] = "ending";
				let { slug } = theme;

				if (theme.type === "OP") {
					kind = "opening";
				}

				if (entry.version && entry.version > 1) {
					slug = `${theme.slug}v${entry.version}`;
				}

				songs.push({
					audioUrl: audio.link,
					episodes: entry.episodes,
					kind,
					slug,
				});
			}
		}
	}

	return songs;
};

export const playsIn = (episodes: string | null, episode: number) => {
	if (!episodes?.trim()) {
		return true;
	}

	return episodes.split(/[,;]/u).some((part) => {
		const range = /^\s*(?<from>\d+)\s*-\s*(?<to>\d*)\s*$/u.exec(part)?.groups;

		if (range) {
			return Number(range.from) <= episode && (!range.to || episode <= Number(range.to));
		}

		return Number(part.trim()) === episode;
	});
};

export const songsForEpisode = (songs: ThemeSong[], episode: number) => {
	/** The most songs of a kind tried when none is listed for the episode. */
	const unlistedLimit = 8;

	return (["opening", "ending"] as const).flatMap((kind) => {
		const ofKind = songs.filter((song) => song.kind === kind);
		const listed = ofKind.filter((song) => playsIn(song.episodes, episode));

		if (listed.length > 0) {
			return listed;
		}

		// AnimeThemes' episode lists are often unfinished, so every song is tried when there
		// are few.
		if (ofKind.length <= unlistedLimit) {
			return ofKind;
		}

		return [];
	});
};

export const songsFor = async (anime: Anime, episode: number) => {
	const sequels = anime.relations.filter((relation) => relation.type === "SEQUEL");

	// A season goes on in a series, not in a film or a special.
	const sequel =
		sequels.find(({ anime: next }) => next.format === "TV" || next.format === "ONA") ?? sequels[0];

	// An unknown episode count never ends the season early.
	const lastEpisode = anime.episodes || Number.POSITIVE_INFINITY;

	// A provider can number a sequel's episodes on from this anime's last.
	if (sequel && episode > lastEpisode) {
		return songsForEpisode(await fetchSongs(sequel.anime.id), episode - lastEpisode);
	}

	return songsForEpisode(await fetchSongs(anime.id), episode);
};
