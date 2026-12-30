import type { ThemeSong } from "./themes";

/** A song AnimeThemes lists for `episodes`. */
export const song = (
	kind: ThemeSong["kind"],
	slug: string,
	episodes: string | null,
): ThemeSong => ({
	audioUrl: `https://a.animethemes.moe/${slug}.ogg`,
	episodes,
	kind,
	slug,
});

/** What AnimeThemes' API answered for AniList 20920 on 2026-12-30. */
export const danMachi = {
	data: {
		filterAnimeByExternalSite: [
			{
				themes: [
					{
						entries: [
							{
								episodes: null,
								version: 1,
								videos: {
									nodes: [
										{
											audio: {
												link: "https://a.animethemes.moe/DanMachi-OP1.ogg",
											},
											nc: true,
										},
									],
								},
							},
						],
						slug: "OP1",
						type: "OP",
					},
					{
						entries: [
							{
								episodes: "2-5, 7-12",
								version: 1,
								videos: {
									nodes: [
										{
											audio: {
												link: "https://a.animethemes.moe/DanMachi-ED1.ogg",
											},
											nc: true,
										},
									],
								},
							},
							{
								episodes: "13",
								version: 2,
								videos: {
									nodes: [
										{
											audio: {
												link: "https://a.animethemes.moe/DanMachi-ED1.ogg",
											},
											nc: true,
										},
									],
								},
							},
						],
						slug: "ED1",
						type: "ED",
					},
					{
						entries: [
							{
								episodes: "6",
								version: 1,
								videos: {
									nodes: [
										{
											audio: {
												link: "https://a.animethemes.moe/DanMachi-ED2.ogg",
											},
											nc: true,
										},
									],
								},
							},
						],
						slug: "ED2",
						type: "ED",
					},
				],
			},
		],
	},
};
