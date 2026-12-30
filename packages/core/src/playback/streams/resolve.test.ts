import { beforeEach, describe, expect, test } from "bun:test";

import { defined } from "@sora/shared";

import { anime } from "../../catalog/models/anime.fixture";
import { UnknownEpisodeError, PlaybackUnavailableError } from "../../errors";
import type { SkipSegment } from "../../models/playback";
import type { ContentLanguage } from "../../models/series";
import { chooseVersion } from "../choice";
import type { EpisodeVersion } from "../episodes/versions";
import { Label } from "../providers/label";
import type {
	ProviderScript,
	ProviderStream,
	ProviderVideo,
	StreamProvider,
} from "../providers/provider";
import { master } from "../proxy/playlist.fixture";
import { StreamUpstreamError } from "../proxy/upstream-error";
import { videoKey } from "../skips/store";
import type { StoredSkipDetection } from "../skips/store";
import { formatTimestamp } from "../subtitles/vtt";
import { Encode } from "./align.fixture";
import { probeSubtitleLanguages, streams, timelineShifts } from "./resolve";
import type { PlaybackDependencies } from "./resolve";
import { dub, sub } from "./resolve.fixture";
import { Script } from "./script.fixture";

/** A provider stand-in that lists episode 3 and streams the languages it has. */
interface FakeProvider {
	id: string;
	locale: string;
	/** The languages its stored episode list gives episode 3. */
	languages: ContentLanguage[];
	/** The languages its player streams, when they differ from what its list says. */
	streams?: ContentLanguage[];
	/** How long it takes to answer, in milliseconds. */
	delayMs?: number;
	/** How long it takes to list its episodes, in milliseconds. */
	listDelayMs?: number;
	fails?: boolean;
	/** Whether its streams come without their usual subtitle tracks, such as hardsubbed ones. */
	noSubtitles?: boolean;
	/** Both versions list the very same subtitle URL. */
	sharedSubtitles?: boolean;
	/** Whether its subtitle files cannot be fetched from any host. */
	unreachableSubtitles?: boolean;
	/** Whether its videos cannot be fetched from any host. */
	unreachableVideo?: boolean;
	/** The skip segments its player ships with each language's stream. */
	skipSegments?: Partial<Record<ContentLanguage, SkipSegment[]>>;
	/** Subtitle tracks only one language's stream carries, by their labels. */
	extraSubtitles?: Partial<Record<ContentLanguage, string[]>>;
	/** Whether its usual English comes with an original ASS script. */
	styled?: boolean;
	/** The audio languages its dub's playlist lists; none named when left out. */
	dubAudio?: string[];
	/** Whether its sub and dub are one playlist with both audios, as MegaPlay's newer episodes are. */
	sharedPlaylist?: boolean;
}

const units = new Map<string, ContentLanguage[]>();

/** How long each provider takes to list its episodes, in milliseconds. */
const listDelays = new Map<string, number>();

/** The audio languages each playlist lists, by playlist URL; none named when missing. */
const audioLanguages = new Map<string, string[]>();

/** The playlists `readPlaylist` was asked for. */
const read: string[] = [];
const resolved: string[] = [];

/** Segment start times `streamTimeline` hands out, by playlist URL. */
const timelines = new Map<string, number[]>();

/** Video lengths `streamTimeline` hands out, by playlist URL; unknown when missing. */
const durations = new Map<string, number>();

/** WebVTT files `readSubtitle` hands out, by subtitle URL; unreadable when missing. */
const subtitleFiles = new Map<string, string>();

/** The script subtitle files in these tests show. */
const script = new Script();

/** What `getSkipDetections` finds, by video key. */
const detections = new Map<string, StoredSkipDetection>();

/** Episodes `requestSkipDetection` was asked for. */
const detectionRequests: number[] = [];

const request = {
	episode: 3,
	seriesId: "series",
};

const options = {
	accountId: "account",
	streamBaseUrl: "https://sora.example/v1/streams/",
};

/** The fake providers and stored lists resolving asks, and the dependencies that reach them. */
class Fake {
	/** The versions the stored episode lists offer, for `watchable`. */
	offered: EpisodeVersion[] = [];

	/** The subtitle languages `recordSubtitleLanguages` was last asked to store. */
	recordedLanguages: readonly string[] = [];

	/** The providers resolving asks, filled in place by {@link Fake.use}. */
	readonly providers: StreamProvider[] = [];

	readonly dependencies: PlaybackDependencies = {
		canFetchStream: (url) => Promise.resolve(!url.includes(".unreachable.")),
		createStreamToken: (url, _kind, _headers, signed) => {
			let token = `token:${url}`;

			if (signed?.shifts) {
				token = `${token}@${JSON.stringify(signed.shifts)}`;
			}

			if (signed?.audio) {
				return `${token}~${signed.audio}`;
			}

			return token;
		},
		getAnime: (id) => Promise.resolve(anime(id)),
		getProviderUnits: async (_anime, provider) => {
			await Bun.sleep(listDelays.get(provider.id) ?? 0);

			return [
				{
					addedAt: null,
					id: `${provider.id}:3`,
					isFiller: null,
					languages: units.get(provider.id) ?? null,
					number: 3,
					title: "Episode 3",
				},
			];
		},
		getSkipDetections: (keys) =>
			Promise.resolve(
				new Map(
					keys.flatMap((key) => {
						if (detections.has(key)) {
							return [[key, defined(detections.get(key))]];
						}

						return [];
					}),
				),
			),
		locateEpisode: (seriesId) =>
			Promise.resolve({
				anilistId: 154_587,
				number: 3,
				seriesId,
			}),
		providers: this.providers,
		readPlaylist: (url) => {
			read.push(url);

			if (url.includes(".unreachable.")) {
				return Promise.reject(new StreamUpstreamError("Upstream could not be reached", null));
			}

			return Promise.resolve({
				content: master(audioLanguages.get(url) ?? []),
				url,
			});
		},
		readSubtitle: (url) => Promise.resolve(subtitleFiles.get(url) ?? null),
		recordSubtitleLanguages: (_seriesId, languages) => {
			this.recordedLanguages = languages;

			return Promise.resolve();
		},
		requestSkipDetection: (payload) => {
			detectionRequests.push(payload.episode);

			return Promise.resolve();
		},
		streamTimeline: ({ url }) =>
			Promise.resolve({
				duration: durations.get(url) ?? null,
				starts: timelines.get(url) ?? [],
			}),
		warmStream: () => Promise.resolve(),
		watchable: () => Promise.resolve(this.offered),
	};

	/** Makes `list` the providers resolving asks. */
	use(list: FakeProvider[]) {
		units.clear();
		listDelays.clear();
		audioLanguages.clear();
		this.providers.splice(
			0,
			this.providers.length,
			...list.map((provider) => {
				units.set(provider.id, provider.languages);
				listDelays.set(provider.id, provider.listDelayMs ?? 0);

				let dubPlaylist = "dub";

				if (provider.sharedPlaylist) {
					dubPlaylist = "master";
				}

				if (provider.dubAudio) {
					audioLanguages.set(
						`https://${provider.id}.example/${dubPlaylist}.m3u8`,
						provider.dubAudio,
					);
				}

				return {
					findMedia: () => Promise.resolve(null),
					id: provider.id,
					listEpisodes: () => Promise.resolve([]),
					listsLanguages: true,
					locale: provider.locale,
					resolveStream: async (
						episodeId: string,
						language: ContentLanguage,
					): Promise<ProviderStream> => {
						resolved.push(`${episodeId}/${language}`);
						await Bun.sleep(provider.delayMs ?? 0);

						if (provider.fails) {
							throw new Error(`${provider.id} is down`);
						}

						if (!(provider.streams ?? provider.languages).includes(language)) {
							throw new Error(`${provider.id} has no ${language} source`);
						}

						const subtitles: ProviderVideo["subtitles"] = [];

						const includeTracks =
							!provider.noSubtitles && (language === "sub" || provider.sharedSubtitles);

						if (includeTracks) {
							let englishHost = `${provider.id}.example`;

							if (provider.unreachableSubtitles) {
								englishHost = `${provider.id}.unreachable.example`;
							}

							let styling: ProviderScript | undefined;

							if (provider.styled) {
								styling = {
									fonts: [],
									url: `https://${englishHost}/en.ass`,
								};
							}

							subtitles.push(
								{
									format: "vtt",
									label: "English",
									language: "en",
									script: styling,
									url: `https://${englishHost}/en.vtt`,
								},
								{
									format: null,
									label: "Portuguese",
									language: "pt",
									url: `https://${provider.id}.example/pt.vtt`,
								},
							);
						}

						for (const label of provider.extraSubtitles?.[language] ?? []) {
							subtitles.push({
								format: "vtt",
								label,
								language: new Label(label).language,
								url: `https://${provider.id}.example/${language}/${encodeURIComponent(label)}.vtt`,
							});
						}

						let videoHost = `${provider.id}.example`;
						let playlist: string = language;

						if (provider.unreachableVideo) {
							videoHost = `${provider.id}.unreachable.example`;
						}

						if (provider.sharedPlaylist) {
							playlist = "master";
						}

						return {
							skipSegments: provider.skipSegments?.[language] ?? [],
							videos: [
								{
									format: "hls",
									headers: {},
									mirrors: [],
									quality: "auto",
									subtitles,
									url: `https://${videoHost}/${playlist}.m3u8`,
								},
							],
						};
					},
				};
			}),
		);
	}

	/** Each resolved version as `language/locale@provider`. */
	async versions() {
		const playback = await streams.resolve(request, options, this.dependencies);

		return playback.media.map(
			(version) => `${version.audio}/${version.locale}@${version.provider}`,
		);
	}
}

const fake = new Fake();
const { dependencies } = fake;

const dubMenu = {
	list(lines: number, secondsApart: number, labels = ["English"], styled = false) {
		fake.use([
			{
				extraSubtitles: { dub: labels },
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				styled,
			},
		]);

		// Only the first is given a file; the rest cannot be read.
		subtitleFiles.set(
			`https://anikoto.example/dub/${encodeURIComponent(defined(labels[0]))}.vtt`,
			new Script(lines).file((index) => index * secondsApart),
		);
	},

	async version() {
		const { media } = await streams.resolve(request, options, dependencies);

		return defined(media[0]);
	},

	async entries() {
		const { subtitles } = await dubMenu.version();

		return subtitles.map((track) => [track.label, track.default]);
	},

	async chosen(label: string) {
		const version = await dubMenu.version();
		const track = defined(version.subtitles.find((candidate) => candidate.label === label));

		return chooseVersion([version], {
			audio: "dub",
			subtitles: {
				dub: {
					kind: track.kind,
					language: track.language,
					variant: track.variant,
				},
			},
		}).subtitle?.label;
	},

	captions(line: string) {
		if (line.includes("0 of")) {
			return "[door slams]";
		}

		return line;
	},

	typeset(file: string) {
		return [
			file,
			// The copy of a sign the script animates, one cue a frame.
			...Array.from(
				{
					length: 6000,
				},
				(_, frame) =>
					`${formatTimestamp(frame / 24)} --> ${formatTimestamp((frame + 1) / 24)} line:0\n<b>Adventurers' Guild</b>`,
			),
		].join("\n\n");
	},
};

beforeEach(() => {
	resolved.length = 0;
	read.length = 0;
	fake.offered = [];
	timelines.clear();
	durations.clear();
	subtitleFiles.clear();
	fake.recordedLanguages = [];
	detections.clear();
	detectionRequests.length = 0;
});

describe("streams.resolve", () => {
	test("serves English dub and sub together, never another locale", async () => {
		fake.use([
			{
				id: "brazilian",
				languages: ["dub"],
				locale: "pt-BR",
			},
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), dub("pt-BR"), sub()];

		expect(await fake.versions()).toEqual(["dub/en@anikoto", "sub/en@anikoto"]);
		await expect(streams.resolve(request, options, dependencies)).resolves.toMatchObject({
			episode: 3,
			seriesId: "series",
		});
	});

	test("says when its stream URLs expire", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [sub()];

		const before = Date.now();
		const { expiresAt } = await streams.resolve(request, options, dependencies);
		expect(Date.parse(expiresAt) - before).toBeGreaterThanOrEqual(6 * 60 * 60 * 1000);
		expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(6 * 60 * 60 * 1000);
	});

	test("gives each version the skip segments of its own stream", async () => {
		// Attack on Titan episode 1: the dub's opening starts 16 seconds later.
		fake.use([
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				skipSegments: {
					dub: [
						{
							end: 230,
							kind: "opening",
							start: 154,
						},
					],
					sub: [
						{
							end: 215,
							kind: "opening",
							start: 138,
						},
					],
				},
			},
		]);
		fake.offered = [dub(), sub()];

		const playback = await streams.resolve(request, options, dependencies);
		expect(playback.media.map((media) => [media.audio, media.skip_segments[0]?.start])).toEqual([
			["dub", 154],
			["sub", 138],
		]);
	});

	describe("a dub given the sub's skip segments", () => {
		const spans = [
			{
				end: 312,
				kind: "opening" as const,
				start: 213,
			},
			{
				end: 1418,
				kind: "ending" as const,
				start: 1328,
			},
		];

		const dubbedSkipSegments = async (dubOffset: number | null, dubSpans = spans) => {
			fake.use([
				{
					id: "anikoto",
					languages: ["sub", "dub"],
					locale: "en",
					skipSegments: {
						dub: dubSpans,
						sub: spans,
					},
				},
			]);
			fake.offered = [dub(), sub()];
			const subTimeline = new Encode(1).boundaries;
			let dubTimeline = new Encode(2).boundaries;

			if (dubOffset !== null) {
				dubTimeline = subTimeline.map((time) => time + dubOffset);
			}

			timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
			timelines.set("https://anikoto.example/dub.m3u8", dubTimeline);

			const playback = await streams.resolve(request, options, dependencies);
			const [dubbed, subbed] = playback.media;

			return [dubbed?.skip_segments, subbed?.skip_segments];
		};

		test("moves them onto the dub's timeline by how far its encode is from the sub's", async () => {
			const [dubbed, subbed] = await dubbedSkipSegments(-1);
			expect(dubbed).toEqual([
				{
					end: 311,
					kind: "opening",
					start: 212,
				},
				{
					end: 1417,
					kind: "ending",
					start: 1327,
				},
			]);
			expect(subbed).toEqual(spans);
		});

		test("leaves spans that differ from the sub's, since they were timed to the dub", async () => {
			const own = [
				{
					end: 313,
					kind: "opening" as const,
					start: 214,
				},
			];

			const segments = await dubbedSkipSegments(-1, own);

			expect(segments[0]).toEqual(own);
		});

		test("leaves them when the encodes do not align", async () => {
			const segments = await dubbedSkipSegments(null);

			expect(segments[0]).toEqual(spans);
		});
	});

	describe("skip segments and the video they came with", () => {
		const subUrl = "https://anikoto.example/sub.m3u8";

		const provided = [
			{
				end: 108,
				kind: "opening" as const,
				start: 0,
			},
			{
				end: 1448,
				kind: "ending" as const,
				start: 1351,
			},
		];

		const subSkipSegments = async (segments: SkipSegment[] = provided) => {
			fake.use([
				{
					id: "anikoto",
					languages: ["sub"],
					locale: "en",
					skipSegments: {
						sub: segments,
					},
				},
			]);
			fake.offered = [sub()];
			const playback = await streams.resolve(request, options, dependencies);

			return playback.media[0]?.skip_segments;
		};

		test("drops them all when one starts after the video ends, since they were timed to another cut", async () => {
			// Dragon Ball: a 1244 s cut without its opening and ending, given the full episode's.
			durations.set(subUrl, 1244);

			expect(await subSkipSegments()).toEqual([]);
		});

		test("ends a segment that runs past the video at its end", async () => {
			durations.set(subUrl, 1440);

			const segments = await subSkipSegments();
			expect(segments?.at(-1)).toEqual({
				end: 1440,
				kind: "ending",
				start: 1351,
			});
		});

		test("keeps them when the video's length cannot be read", async () => {
			expect(await subSkipSegments()).toEqual(provided);
		});

		test("puts the theme songs found in the video in place of the provider's segments", async () => {
			detections.set(videoKey(subUrl), {
				checkedAt: new Date(),
				detection: {
					ending: null,
					opening: {
						end: 187.8,
						start: 98.1,
					},
				},
				songs: 2,
			});

			expect(await subSkipSegments()).toEqual([
				{
					end: 187.8,
					kind: "opening",
					start: 98.1,
				},
				{
					end: 1448,
					kind: "ending",
					start: 1351,
				},
			]);
		});

		test("gives no opening when its song plays only late in the video", async () => {
			detections.set(videoKey(subUrl), {
				checkedAt: new Date(),
				detection: {
					ending: null,
					opening: "none",
				},
				songs: 2,
			});

			const segments = await subSkipSegments();
			expect(segments?.map((segment) => segment.kind)).toEqual(["ending"]);
		});

		test("keeps the provider's ending when the ending song plays elsewhere", async () => {
			// 86 EIGHTY-SIX Part 2 episode 12: an ending song plays over the story long before the credits.
			detections.set(videoKey(subUrl), {
				checkedAt: new Date(),
				detection: {
					ending: {
						end: 623.7,
						start: 534.5,
					},
					opening: "none",
				},
				songs: 3,
			});

			expect(await subSkipSegments()).toEqual([
				{
					end: 1448,
					kind: "ending",
					start: 1351,
				},
			]);
		});

		test("takes the ending song over the provider's ending it overlaps", async () => {
			detections.set(videoKey(subUrl), {
				checkedAt: new Date(),
				detection: {
					ending: {
						end: 1440.3,
						start: 1339.1,
					},
					opening: "none",
				},
				songs: 3,
			});

			expect(await subSkipSegments()).toEqual([
				{
					end: 1440.3,
					kind: "ending",
					start: 1339.1,
				},
			]);
		});

		test("plays with the provider's segments when stored detections cannot be read", async () => {
			const playback = await streams.resolve(request, options, {
				...dependencies,
				getSkipDetections: () => Promise.reject(new Error("relation does not exist")),
			});

			expect(playback.media.length).toBeGreaterThan(0);
		});

		test("asks for no songs to be looked for, since the episode may never be played", async () => {
			await subSkipSegments();

			expect(detectionRequests).toEqual([]);
		});

		test("asks for the episode's songs to be looked for once it starts, and the next episode's", async () => {
			await streams.started(request, dependencies);

			expect(detectionRequests.toSorted()).toEqual([3, 4]);
		});
	});

	test("gives no skip segments for a stream whose player reports none", async () => {
		fake.use([
			{
				id: "animeparadise",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [sub()];

		const playback = await streams.resolve(request, options, dependencies);
		expect(playback.media[0]?.skip_segments).toEqual([]);
	});

	test("hands out proxy URLs a player can fetch as is", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [sub()];

		const playback = await streams.resolve(request, options, dependencies);
		const [version] = playback.media;
		expect(version?.sources.map((source) => source.url)).toEqual([
			`https://sora.example/v1/streams/${encodeURIComponent("token:https://anikoto.example/sub.m3u8")}`,
		]);
		expect(version?.subtitles.map((subtitle) => subtitle.url)).toEqual([
			`https://sora.example/v1/streams/${encodeURIComponent("token:https://anikoto.example/en.vtt")}`,
			`https://sora.example/v1/streams/${encodeURIComponent("token:https://anikoto.example/pt.vtt")}`,
		]);
	});

	test("tries dub and sub in English when no provider says which languages the episode has", async () => {
		fake.use([
			{
				id: "megaplay",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);

		expect(await fake.versions()).toEqual(["dub/en@megaplay", "sub/en@megaplay"]);
	});

	test("leaves out a version no provider can stream right now", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await fake.versions()).toEqual(["sub/en@anikoto"]);
		expect(resolved.toSorted()).toEqual(["anikoto:3/dub", "anikoto:3/sub"]);
	});

	test("asks for a dub a provider's stored list leaves out, as for Banished from the Hero's Party episode 1", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
				streams: ["sub", "dub"],
			},
			{
				id: "megaplay",
				languages: ["sub", "dub"],
				locale: "en",
				streams: ["sub"],
			},
		]);
		fake.offered = [sub()];

		expect(await fake.versions()).toEqual(["dub/en@anikoto", "sub/en@anikoto"]);
	});

	test("asks providers whose list has the version before those whose list leaves it out", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
				streams: ["sub", "dub"],
			},
			{
				id: "animeparadise",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await fake.versions()).toEqual(["dub/en@animeparadise", "sub/en@anikoto"]);
		expect(resolved.filter((call) => call.endsWith("/dub"))).toEqual(["animeparadise:3/dub"]);
	});

	test("does not ask providers whose list leaves the version out when one that lists it streams it", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
			{
				id: "animeparadise",
				languages: ["sub"],
				locale: "en",
				streams: ["sub", "dub"],
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await fake.versions()).toEqual(["dub/en@anikoto", "sub/en@anikoto"]);
		expect(resolved.filter((call) => call.endsWith("/dub"))).toEqual(["anikoto:3/dub"]);
	});

	test("asks every provider whose list leaves the version out at once, not in turn", async () => {
		fake.use(
			["anikoto", "animeparadise", "megaplay", "allmanga"].map((id) => ({
				delayMs: 40,
				id,
				languages: ["sub"],
				locale: "en",
			})),
		);
		fake.offered = [sub()];

		const started = performance.now();
		expect(await fake.versions()).toEqual(["sub/en@anikoto"]);
		// In turn, the four dub requests would take 160 ms.
		expect(performance.now() - started).toBeLessThan(120);
		expect(resolved.filter((call) => call.endsWith("/dub"))).toHaveLength(4);
	});

	test("serves an unlisted version from the first provider in priority order, not the fastest", async () => {
		fake.use([
			{
				delayMs: 30,
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
				streams: ["sub", "dub"],
			},
			{
				id: "animeparadise",
				languages: ["sub"],
				locale: "en",
				streams: ["sub", "dub"],
			},
		]);
		fake.offered = [sub()];

		expect(await fake.versions()).toEqual(["dub/en@anikoto", "sub/en@anikoto"]);
	});

	test("asks for dub and sub even when no stored list offers either", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["raw"],
				locale: "en",
				streams: ["raw", "sub", "dub"],
			},
		]);
		fake.offered = [
			{
				language: "raw",
				locale: null,
			},
		];

		expect(await fake.versions()).toEqual(["dub/en@anikoto", "sub/en@anikoto", "raw/null@anikoto"]);
	});

	test("never serves a version from a provider in another locale", async () => {
		fake.use([
			{
				id: "brazilian",
				languages: ["sub", "dub"],
				locale: "pt-BR",
			},
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await fake.versions()).toEqual(["sub/en@anikoto"]);
	});

	test("keeps a dub's own dialogue even when no sub is available", async () => {
		fake.use([
			{
				extraSubtitles: { dub: ["English"] },
				id: "anikoto",
				languages: ["dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub()];

		const playback = await streams.resolve(request, options, dependencies);
		expect(playback.media[0]?.subtitles.map((track) => track.label)).toEqual(["English"]);
		expect(playback.media[0]?.hardsub).toBe(false);
	});

	test("keeps every subtitle language, English first, named by its tag", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [sub()];

		const playback = await streams.resolve(request, options, dependencies);
		expect(playback.media[0]?.subtitles.map((track) => [track.language, track.label])).toEqual([
			["en", "English"],
			["pt", "Portuguese"],
		]);
	});

	test("names distinct files with the same subtitle label as selectable alternates", async () => {
		fake.use([
			{
				extraSubtitles: { sub: ["English 2", "English 3"] },
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [sub()];

		const playback = await streams.resolve(request, options, dependencies);
		const tracks = playback.media[0]?.subtitles ?? [];
		expect(tracks.map((track) => track.label)).toEqual([
			"English",
			"English (Alternate)",
			"English (Alternate 2)",
			"Portuguese",
		]);
		expect(new Set(tracks.map((track) => track.variant)).size).toBe(tracks.length);
	});

	test("prefers a later provider's subtitle tracks to burned-in subtitles", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
				noSubtitles: true,
			},
			{
				id: "allmanga",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [sub()];

		expect(await fake.versions()).toEqual(["sub/en@allmanga"]);
		const playback = await streams.resolve(request, options, dependencies);
		expect(playback.media[0]?.hardsub).toBe(false);
	});

	test("skips a sub whose English subtitles cannot be fetched", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				unreachableSubtitles: true,
			},
			{
				id: "allmanga",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await fake.versions()).toEqual(["dub/en@anikoto", "sub/en@allmanga"]);
	});

	test("skips a provider whose video host cannot be reached", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				unreachableVideo: true,
			},
			{
				id: "allmanga",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await fake.versions()).toEqual(["dub/en@allmanga", "sub/en@allmanga"]);
	});

	test("passes over a dub whose playlist has no English audio yet", async () => {
		fake.use([
			{
				dubAudio: ["ja"],
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
			{
				dubAudio: ["en"],
				id: "allmanga",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await fake.versions()).toEqual(["dub/en@allmanga", "sub/en@anikoto"]);
	});

	test("uses a different provider when playback already failed on the first two", async () => {
		fake.use(
			["anikoto", "megaplay", "allmanga"].map((id) => ({
				id,
				languages: ["sub", "dub"],
				locale: "en",
			})),
		);

		const playback = await streams.resolve(
			request,
			{
				...options,
				excludeProviders: ["anikoto", "megaplay"],
			},
			dependencies,
		);

		expect(playback.media.map(({ audio, provider }) => [audio, provider])).toEqual([
			["dub", "allmanga"],
			["sub", "allmanga"],
		]);
		expect(await fake.versions()).toEqual(["dub/en@anikoto", "sub/en@anikoto"]);
	});

	test("offers no dub when no provider's dub has English audio", async () => {
		fake.use([
			{
				dubAudio: ["ja"],
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await fake.versions()).toEqual(["sub/en@anikoto"]);
	});

	test("plays a dub sharing the sub's playlist with English audio, probing the playlist once, as for Overgeared episode 8", async () => {
		fake.use([
			{
				dubAudio: ["ja", "en", "ar"],
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				sharedPlaylist: true,
			},
		]);
		fake.offered = [dub(), sub()];

		const playback = await streams.resolve(request, options, dependencies);

		expect(
			playback.media.map((version) => [version.audio, version.sources.map((source) => source.url)]),
		).toEqual([
			[
				"dub",
				[
					`https://sora.example/v1/streams/${encodeURIComponent("token:https://anikoto.example/master.m3u8~en")}`,
				],
			],
			[
				"sub",
				[
					`https://sora.example/v1/streams/${encodeURIComponent("token:https://anikoto.example/master.m3u8")}`,
				],
			],
		]);
		expect(read).toEqual(["https://anikoto.example/master.m3u8"]);
	});

	test("reads a playlist once for the probe, the warm-up, aligning the dub, and checking skip segments", async () => {
		fake.use([
			{
				dubAudio: ["ja", "en"],
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				sharedPlaylist: true,
			},
		]);
		fake.offered = [dub(), sub()];
		const warmed = Promise.withResolvers<undefined>();

		await streams.resolve(request, options, {
			...dependencies,
			streamTimeline: async ({ url, headers }, readPlaylist) => {
				await defined(readPlaylist)(url, headers);

				return {
					duration: null,
					starts: [],
				};
			},
			warmStream: async ({ url, headers }, readPlaylist) => {
				await defined(readPlaylist)(url, headers);
				warmed.resolve(undefined);
			},
		});
		await warmed.promise;

		expect(read).toEqual(["https://anikoto.example/master.m3u8"]);
	});

	test("reads a playlist again after a read of it failed", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
			},
		]);
		fake.offered = [sub()];
		let failures = 1;

		const playback = await streams.resolve(request, options, {
			...dependencies,
			readPlaylist: (url) => {
				read.push(url);

				if (failures > 0) {
					failures -= 1;

					return Promise.reject(new StreamUpstreamError("Upstream throttles", 429));
				}

				return Promise.resolve({
					content: master([]),
					url,
				});
			},
			streamTimeline: async ({ url, headers }, readPlaylist) => {
				await defined(readPlaylist)(url, headers);

				return {
					duration: null,
					starts: [],
				};
			},
		});

		expect(playback.media.map((version) => version.audio)).toEqual(["sub"]);
		expect(read).toEqual(["https://anikoto.example/sub.m3u8", "https://anikoto.example/sub.m3u8"]);
	});

	test("keeps Ragna Crimson 18's own dub timing", async () => {
		fake.use([
			{
				extraSubtitles: { dub: ["English"] },
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));
		subtitleFiles.set("https://anikoto.example/dub/English.vtt", script.file(script.onSub));
		const { media } = await streams.resolve(request, options, dependencies);
		expect(media.map((version) => decodeURIComponent(defined(version.subtitles[0]).url))).toEqual([
			"https://sora.example/v1/streams/token:https://anikoto.example/dub/English.vtt",
			"https://sora.example/v1/streams/token:https://anikoto.example/en.vtt",
		]);
	});

	test("keeps both scripts when the dub is a different translation, as in Ragna Crimson 22", async () => {
		fake.use([
			{
				extraSubtitles: { dub: ["English"] },
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		const { boundaries } = new Encode(1);
		timelines.set("https://anikoto.example/sub.m3u8", boundaries);
		timelines.set(
			"https://anikoto.example/dub.m3u8",
			boundaries.map((time) => time + 1),
		);
		subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));
		subtitleFiles.set(
			"https://anikoto.example/dub/English.vtt",
			script.file(
				(index) => script.onSub(index) + 1,
				(line) => `Dub ${line}`,
			),
		);

		const { media } = await streams.resolve(request, options, dependencies);
		expect(media[0]?.subtitles.map((track) => decodeURIComponent(track.url))).toEqual([
			"https://sora.example/v1/streams/token:https://anikoto.example/dub/English.vtt",
			'https://sora.example/v1/streams/token:https://anikoto.example/en.vtt@[{"from":0,"offset":1,"rate":0}]',
		]);
	});

	test("keeps a shared English file on both versions without retiming it", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				sharedSubtitles: true,
			},
		]);
		subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));
		const { media } = await streams.resolve(request, options, dependencies);
		const expected = "https://sora.example/v1/streams/token:https://anikoto.example/en.vtt";
		expect(media.map((version) => decodeURIComponent(defined(version.subtitles[0]).url))).toEqual([
			expected,
			expected,
		]);
	});

	test("borrows dialogue when the dub file cannot be fetched on any host", async () => {
		fake.use([
			{
				extraSubtitles: { dub: ["English"] },
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));
		const { boundaries } = new Encode(1);
		timelines.set("https://anikoto.example/sub.m3u8", boundaries);
		timelines.set("https://anikoto.example/dub.m3u8", boundaries);

		const { media } = await streams.resolve(request, options, {
			...dependencies,
			canFetchStream: (url) => Promise.resolve(!url.endsWith("/dub/English.vtt")),
		});

		expect(decodeURIComponent(defined(media[0]?.subtitles[0]).url)).toContain(
			"anikoto.example/en.vtt@",
		);
	});

	test("falls back to the sub when the dub's English file is empty", async () => {
		fake.use([
			{
				extraSubtitles: { dub: ["English"] },
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		subtitleFiles.set("https://anikoto.example/dub/English.vtt", "WEBVTT\n\n");
		subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));
		const { boundaries } = new Encode(1);
		timelines.set("https://anikoto.example/sub.m3u8", boundaries);
		timelines.set("https://anikoto.example/dub.m3u8", boundaries);
		const { media } = await streams.resolve(request, options, dependencies);
		expect(decodeURIComponent(defined(media[0]?.subtitles[0]).url)).toContain(
			"anikoto.example/en.vtt@",
		);
	});

	test("borrows dialogue for a signs-only dub, as in 86 episode 5", async () => {
		fake.use([
			{
				extraSubtitles: { dub: ["English Signs"] },
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		const subTimeline = new Encode(1).boundaries;
		timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
		timelines.set(
			"https://anikoto.example/dub.m3u8",
			subTimeline.map((time) => time + 2),
		);

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed] = playback.media;
		expect(dubbed?.audio).toBe("dub");
		expect(dubbed?.subtitles.map((track) => decodeURIComponent(track.url))).toEqual([
			'https://sora.example/v1/streams/token:https://anikoto.example/en.vtt@[{"from":0,"offset":2,"rate":0}]',
			"https://sora.example/v1/streams/token:https://anikoto.example/dub/English%20Signs.vtt",
		]);
	});

	test("borrows the sub's signs for a dub without its own, as Death Note's Signs & Songs track", async () => {
		fake.use([
			{
				extraSubtitles: { sub: ["English (English Signs & Songs [Redc4t])"] },
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		const subTimeline = new Encode(1).boundaries;
		timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
		timelines.set(
			"https://anikoto.example/dub.m3u8",
			subTimeline.map((time) => time + 2),
		);

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed, subbed] = playback.media;
		const signs = encodeURIComponent("English (English Signs & Songs [Redc4t])");

		expect(
			dubbed?.subtitles.map((track) => [
				track.label,
				track.kind,
				decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
			]),
		).toEqual([
			[
				"English (Translation)",
				null,
				'https://anikoto.example/en.vtt@[{"from":0,"offset":2,"rate":0}]',
			],
			[
				"English (Signs, Translation)",
				"signs",
				`https://anikoto.example/sub/${signs}.vtt@[{"from":0,"offset":2,"rate":0}]`,
			],
		]);
		expect(subbed?.subtitles.map((track) => track.label)).toEqual([
			"English",
			"English (Signs)",
			"Portuguese",
		]);
	});

	test("keeps the dub's own captions, transcript and signs without duplicate English tracks", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: [
						"English (English Closed Captions [CR])",
						"English (English Signs [CR])",
						"English (AI)",
					],
					sub: ["English (AI)"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		const subTimeline = new Encode(1).boundaries;
		timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
		timelines.set(
			"https://anikoto.example/dub.m3u8",
			subTimeline.map((time) => time + 2),
		);

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed, subbed] = playback.media;
		expect(
			dubbed?.subtitles.map((track) => [
				track.label,
				track.kind,
				track.generated,
				track.default,
				decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
			]),
		).toEqual([
			[
				"English (CC)",
				"captions",
				false,
				true,
				`https://anikoto.example/dub/${encodeURIComponent("English (English Closed Captions [CR])")}.vtt`,
			],
			[
				"English (AI)",
				null,
				true,
				false,
				`https://anikoto.example/dub/${encodeURIComponent("English (AI)")}.vtt`,
			],
			[
				"English (Signs)",
				"signs",
				false,
				false,
				`https://anikoto.example/dub/${encodeURIComponent("English (English Signs [CR])")}.vtt`,
			],
		]);
		expect(subbed?.subtitles.map((track) => [track.label, track.default])).toEqual([
			["English", true],
			["English (AI)", false],
			["Portuguese", false],
		]);
	});

	test("gives a dub its own AI transcript, shown from the start, when its encode does not align with the sub's, as for That Time I Got Reincarnated as a Slime OAD episode 1", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: ["English (AI)"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		timelines.set("https://anikoto.example/sub.m3u8", new Encode(1).boundaries);
		timelines.set("https://anikoto.example/dub.m3u8", new Encode(2).boundaries);

		const playback = await streams.resolve(request, options, dependencies);
		expect(
			playback.media[0]?.subtitles.map((track) => [
				track.label,
				track.generated,
				track.default,
				decodeURIComponent(track.url),
			]),
		).toEqual([
			[
				"English (AI)",
				true,
				true,
				`https://sora.example/v1/streams/token:https://anikoto.example/dub/${encodeURIComponent("English (AI)")}.vtt`,
			],
		]);
	});

	test("keeps native tracks and borrows missing languages when both encodes are the same length", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: [
						"English",
						"English (Forced)",
						"Arabic",
						"Spanish (Latin America)",
						"Spanish (Spain)",
					],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		// The dub is cut every 4.004 s, so it has no boundaries at scene cuts to align by.
		timelines.set("https://anikoto.example/sub.m3u8", new Encode(1).boundaries);
		timelines.set(
			"https://anikoto.example/dub.m3u8",
			Array.from(
				{
					length: 360,
				},
				(_, index) => index * 4.004,
			),
		);
		durations.set("https://anikoto.example/sub.m3u8", 1439.94);
		durations.set("https://anikoto.example/dub.m3u8", 1439.94);

		// The dub's English is the sub's, set in bold.
		subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));
		subtitleFiles.set(
			"https://anikoto.example/dub/English.vtt",
			script.file(script.onSub, (line) => `<b>${line}</b>`),
		);

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed, subbed] = playback.media;
		const lineUp = '@[{"from":0,"offset":0,"rate":0}]';

		expect(
			dubbed?.subtitles.map((track) => [
				track.label,
				track.language,
				track.default,
				decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
			]),
		).toEqual([
			["English", "en", true, `https://anikoto.example/dub/English.vtt`],
			[
				"English (Signs)",
				"en",
				false,
				`https://anikoto.example/dub/${encodeURIComponent("English (Forced)")}.vtt`,
			],
			["Arabic", "ar", false, `https://anikoto.example/dub/Arabic.vtt`],
			[
				"Spanish (Latin America)",
				"es-419",
				false,
				`https://anikoto.example/dub/${encodeURIComponent("Spanish (Latin America)")}.vtt`,
			],
			[
				"Spanish (Spain)",
				"es-ES",
				false,
				`https://anikoto.example/dub/${encodeURIComponent("Spanish (Spain)")}.vtt`,
			],
		]);
		expect(
			subbed?.subtitles.map((track) => [
				track.label,
				decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
			]),
		).toEqual([
			["English", "https://anikoto.example/en.vtt"],
			["Arabic", `https://anikoto.example/dub/Arabic.vtt${lineUp}`],
			["Portuguese", "https://anikoto.example/pt.vtt"],
			[
				"Spanish (Latin America)",
				`https://anikoto.example/dub/${encodeURIComponent("Spanish (Latin America)")}.vtt${lineUp}`,
			],
			[
				"Spanish (Spain)",
				`https://anikoto.example/dub/${encodeURIComponent("Spanish (Spain)")}.vtt${lineUp}`,
			],
		]);
		expect(fake.recordedLanguages.toSorted()).toEqual(["ar", "en", "es-419", "es-ES", "pt"]);
	});

	describe("a dub listing the sub's English file, timed to the sub's picture, as Himouto! Umaru-chan R does", () => {
		beforeEach(() => {
			fake.use([
				{
					extraSubtitles: {
						dub: ["English", "German"],
					},
					id: "anikoto",
					languages: ["sub", "dub"],
					locale: "en",
				},
			]);
			fake.offered = [dub(), sub()];
			const subTimeline = new Encode(1).boundaries;
			timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
			timelines.set(
				"https://anikoto.example/dub.m3u8",
				subTimeline.map((time) => time + 5),
			);
			subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));
			subtitleFiles.set("https://anikoto.example/dub/English.vtt", script.file(script.onSub));
		});

		test("serves the sub's file moved onto the dub's picture", async () => {
			const playback = await streams.resolve(request, options, dependencies);
			const [dubbed] = playback.media;

			expect(
				dubbed?.subtitles.map((track) =>
					decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
				),
			).toEqual([
				'https://anikoto.example/en.vtt@[{"from":0,"offset":5,"rate":0}]',
				"https://anikoto.example/dub/German.vtt",
			]);
		});

		test("keeps the dub's file when the provider timed it to the dub's picture", async () => {
			subtitleFiles.set(
				"https://anikoto.example/dub/English.vtt",
				script.file((index) => script.onSub(index) + 5),
			);

			const playback = await streams.resolve(request, options, dependencies);

			expect(decodeURIComponent(defined(playback.media[0]?.subtitles[0]).url)).toBe(
				"https://sora.example/v1/streams/token:https://anikoto.example/dub/English.vtt",
			);
		});
	});

	test("serves a dub's tracks timed to the dub as they are, before the sub's, and moves them back onto the sub, as for Kaiju No. 8 episode 11", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: ["English", "German"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		const subTimeline = new Encode(1).boundaries;
		timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
		timelines.set(
			"https://anikoto.example/dub.m3u8",
			subTimeline.map((time) => time + 5),
		);
		subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));

		// Timed by hand to the dub's picture, each line within half a second of it.
		subtitleFiles.set(
			"https://anikoto.example/dub/English.vtt",
			script.file((index) => script.onSub(index) + 5 + (index % 2) * 0.4),
		);

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed, subbed] = playback.media;

		expect(
			dubbed?.subtitles.map((track) => [
				track.label,
				track.default,
				decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
			]),
		).toEqual([
			["English", true, "https://anikoto.example/dub/English.vtt"],
			[
				"English (Translation)",
				false,
				'https://anikoto.example/en.vtt@[{"from":0,"offset":5,"rate":0}]',
			],
			["German", false, "https://anikoto.example/dub/German.vtt"],
		]);
		expect(
			subbed?.subtitles.map((track) =>
				decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
			),
		).toEqual([
			"https://anikoto.example/en.vtt",
			'https://anikoto.example/dub/German.vtt@[{"from":0,"offset":-5,"rate":0}]',
			"https://anikoto.example/pt.vtt",
		]);
	});

	test("keeps each version's tracks separate when the pictures cannot be aligned", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: ["English", "Arabic"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		timelines.set("https://anikoto.example/sub.m3u8", new Encode(1).boundaries);
		timelines.set("https://anikoto.example/dub.m3u8", new Encode(2).boundaries);
		durations.set("https://anikoto.example/sub.m3u8", 1422.1);
		durations.set("https://anikoto.example/dub.m3u8", 1433.2);
		subtitleFiles.set("https://anikoto.example/en.vtt", script.file(script.onSub));
		subtitleFiles.set("https://anikoto.example/dub/English.vtt", script.file(script.onSub));

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed, subbed] = playback.media;

		expect(dubbed?.subtitles.map((track) => track.label)).toEqual(["English", "Arabic"]);
		expect(subbed?.subtitles.map((track) => track.label)).toEqual(["English", "Portuguese"]);
	});

	test("borrows only the missing language on each version when their pictures are offset", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: ["Arabic"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		const subTimeline = new Encode(1).boundaries;
		timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
		timelines.set(
			"https://anikoto.example/dub.m3u8",
			subTimeline.map((time) => time + 7),
		);

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed, subbed] = playback.media;

		expect(dubbed?.subtitles.map((track) => track.label)).toEqual([
			"English (Translation)",
			"Arabic",
		]);
		expect(subbed?.subtitles.map((track) => track.label)).toEqual([
			"English",
			"Arabic",
			"Portuguese",
		]);
	});

	test("keeps the dub's own tracks when the encodes line up", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: ["Arabic"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		const subTimeline = new Encode(1).boundaries;
		timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
		timelines.set("https://anikoto.example/dub.m3u8", subTimeline);

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed] = playback.media;

		expect(dubbed?.subtitles.map((track) => track.label)).toContain("Arabic");
	});

	test("keeps the dub's own tracks when the encodes drift apart, as in Ragna Crimson episode 11", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: ["Arabic"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		const subTimeline = new Encode(1).boundaries;
		timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
		timelines.set(
			"https://anikoto.example/dub.m3u8",
			subTimeline.map((time) => time * (1 - 0.0002)),
		);

		const playback = await streams.resolve(request, options, dependencies);
		const [dubbed] = playback.media;

		expect(dubbed?.subtitles.map((track) => track.label)).toEqual([
			"English (Translation)",
			"Arabic",
		]);
	});

	test("gives a dub no subtitles when its encode does not align with the sub's", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];
		timelines.set("https://anikoto.example/sub.m3u8", new Encode(1).boundaries);
		timelines.set("https://anikoto.example/dub.m3u8", new Encode(2).boundaries);

		const playback = await streams.resolve(request, options, dependencies);
		expect(playback.media[0]?.subtitles).toEqual([]);
	});

	test("plays a dub whose encode's playlist cannot be read for its alignment", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		const playback = await streams.resolve(request, options, {
			...dependencies,
			streamTimeline: () =>
				Promise.reject(new StreamUpstreamError("Upstream could not be reached", null)),
		});

		expect(playback.media.map((version) => version.audio)).toEqual(["dub", "sub"]);
		expect(playback.media[0]?.subtitles).toEqual([]);
	});

	describe("a dub with only signs and an AI transcript in English, as Is It Wrong to Try to Pick Up Girls in a Dungeon? II episode 1 has", () => {
		beforeEach(() => {
			fake.use([
				{
					extraSubtitles: {
						dub: ["English (AI)", "English (English Signs [CR])"],
					},
					id: "anikoto",
					languages: ["sub", "dub"],
					locale: "en",
				},
			]);
			fake.offered = [dub(), sub()];
			const subTimeline = new Encode(1).boundaries;
			timelines.set("https://anikoto.example/sub.m3u8", subTimeline);
			timelines.set(
				"https://anikoto.example/dub.m3u8",
				subTimeline.map((time) => time + 2),
			);
		});

		test("gets the sub's English, moved onto its picture, before the AI transcript", async () => {
			const playback = await streams.resolve(request, options, dependencies);

			expect(
				playback.media[0]?.subtitles.map((track) => [
					track.label,
					decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
				]),
			).toEqual([
				[
					"English (Translation)",
					'https://anikoto.example/en.vtt@[{"from":0,"offset":2,"rate":0}]',
				],
				["English (AI)", `https://anikoto.example/dub/${encodeURIComponent("English (AI)")}.vtt`],
				[
					"English (Signs)",
					`https://anikoto.example/dub/${encodeURIComponent("English (English Signs [CR])")}.vtt`,
				],
			]);
		});
	});

	describe("a sub whose English comes in more than one file", () => {
		beforeEach(() => {
			fake.use([
				{
					extraSubtitles: { sub: ["English 2"] },
					id: "anikoto",
					languages: ["sub"],
					locale: "en",
				},
			]);
		});

		test("starts with the dialogue when the first has under a third of its lines, as for The Prince of Tennis II: Final Member Selection Match episode 10", async () => {
			subtitleFiles.set(
				"https://anikoto.example/en.vtt",
				new Script(11).file((index) => index * 12),
			);
			subtitleFiles.set(
				"https://anikoto.example/sub/English%202.vtt",
				new Script(258).file(script.onSub),
			);

			const { subtitles } = await dubMenu.version();

			expect(
				subtitles.map((track) => [
					track.label,
					track.default,
					decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
				]),
			).toEqual([
				["English", true, "https://anikoto.example/sub/English%202.vtt"],
				["English (Signs)", false, "https://anikoto.example/en.vtt"],
				["Portuguese", false, "https://anikoto.example/pt.vtt"],
			]);
		});

		test("keeps the provider's order when both are dialogue", async () => {
			subtitleFiles.set(
				"https://anikoto.example/en.vtt",
				new Script(170).file((index) => index * 7),
			);
			subtitleFiles.set(
				"https://anikoto.example/sub/English%202.vtt",
				new Script(258).file(script.onSub),
			);

			const { subtitles } = await dubMenu.version();

			expect(decodeURIComponent(defined(subtitles[0]).url)).toContain("anikoto.example/en.vtt");
		});
	});

	describe("a dub with its own English beside a sub with full English", () => {
		const full = new Script(360);

		beforeEach(() => {
			fake.offered = [dub(), sub()];
			const timeline = new Encode(1).boundaries;
			timelines.set("https://anikoto.example/sub.m3u8", timeline);
			timelines.set("https://anikoto.example/dub.m3u8", timeline);
			subtitleFiles.set("https://anikoto.example/en.vtt", full.file(full.onSub));
		});

		test("starts with the sub's when its own are signs, however many, as for Shangri-La Frontier episode 1", async () => {
			dubMenu.list(100, 12);

			expect(await dubMenu.entries()).toEqual([
				["English (Translation)", true],
				["English (Signs)", false],
			]);
		});

		test("lists signs after an AI transcript", async () => {
			dubMenu.list(100, 12, ["English", "English (AI)"]);

			expect(await dubMenu.entries()).toEqual([
				["English (Translation)", true],
				["English (AI)", false],
				["English (Signs)", false],
			]);
		});

		test("names its signs even when its picture cannot be aligned to the sub's", async () => {
			dubMenu.list(100, 12);
			timelines.set("https://anikoto.example/dub.m3u8", new Encode(2).boundaries);

			expect(await dubMenu.entries()).toEqual([["English (Signs)", true]]);
		});

		test("starts with the sub's dialogue when its signs are the sub's file too, as for Children who Chase Lost Voices", async () => {
			fake.use([
				{
					extraSubtitles: {
						dub: ["English", "English 2"],
						sub: ["English 2"],
					},
					id: "anikoto",
					languages: ["sub", "dub"],
					locale: "en",
				},
			]);
			timelines.set(
				"https://anikoto.example/dub.m3u8",
				new Encode(1).boundaries.map((time) => time + 5),
			);

			const signs = new Script(100).file((index) => index * 12);
			subtitleFiles.set("https://anikoto.example/en.vtt", signs);
			subtitleFiles.set("https://anikoto.example/dub/English.vtt", signs);
			subtitleFiles.set("https://anikoto.example/sub/English%202.vtt", full.file(full.onSub));
			subtitleFiles.set("https://anikoto.example/dub/English%202.vtt", full.file(full.onSub));

			expect(await dubMenu.entries()).toEqual([
				["English (Translation)", true],
				["English (Signs, Translation)", false],
			]);
		});

		describe("copies of the sub's files on a dub whose picture starts later", () => {
			const songs = new Script(100).file((index) => index * 12);

			beforeEach(() => {
				timelines.set(
					"https://anikoto.example/dub.m3u8",
					new Encode(1).boundaries.map((time) => time + 5),
				);
				subtitleFiles.set("https://anikoto.example/sub/English%202.vtt", songs);
			});

			test("come back moved beside the dub's own signs", async () => {
				fake.use([
					{
						extraSubtitles: {
							dub: ["English", "English 2", "English (Signs)"],
							sub: ["English 2"],
						},
						id: "anikoto",
						languages: ["sub", "dub"],
						locale: "en",
					},
				]);
				subtitleFiles.set("https://anikoto.example/dub/English.vtt", full.file(full.onSub));
				subtitleFiles.set("https://anikoto.example/dub/English%202.vtt", songs);

				const { subtitles } = await dubMenu.version();

				expect(
					subtitles.map((track) => [
						track.label,
						decodeURIComponent(track.url).replace("https://sora.example/v1/streams/token:", ""),
					]),
				).toEqual([
					[
						"English (Translation)",
						'https://anikoto.example/en.vtt@[{"from":0,"offset":5,"rate":0}]',
					],
					[
						"English (Signs, Translation)",
						'https://anikoto.example/sub/English%202.vtt@[{"from":0,"offset":5,"rate":0}]',
					],
					["English (Signs)", "https://anikoto.example/dub/English%20(Signs).vtt"],
				]);
			});

			test("come back moved beside the dub's own dialogue", async () => {
				fake.use([
					{
						extraSubtitles: {
							dub: ["German", "German 2"],
							sub: ["German"],
						},
						id: "anikoto",
						languages: ["sub", "dub"],
						locale: "en",
					},
				]);
				const german = full.file(full.onSub, (line) => `Zeile ${line}`);
				subtitleFiles.set("https://anikoto.example/sub/German.vtt", german);
				subtitleFiles.set("https://anikoto.example/dub/German.vtt", german);
				subtitleFiles.set(
					"https://anikoto.example/dub/German%202.vtt",
					new Script(300).file((index) => index * 7),
				);

				expect(await dubMenu.entries()).toEqual([
					["English (Translation)", true],
					["German", false],
					["German (Translation)", false],
				]);
			});
		});

		test("starts with its own when it has about half the sub's lines, as for The Prince of Tennis: Two Samurais, The First Game", async () => {
			dubMenu.list(170, 7);

			expect(await dubMenu.entries()).toEqual([
				["English", true],
				["English (Translation)", false],
			]);
		});

		test("offers no second copy when it has the sub's file", async () => {
			dubMenu.list(100, 12);
			subtitleFiles.set("https://anikoto.example/dub/English.vtt", full.file(full.onSub));

			expect(await dubMenu.entries()).toEqual([["English", true]]);
		});

		describe("when the sub's are captions", () => {
			beforeEach(() => {
				subtitleFiles.set(
					"https://anikoto.example/en.vtt",
					full.file(full.onSub, dubMenu.captions),
				);
			});

			test("starts with its own dialogue", async () => {
				dubMenu.list(300, 7);

				expect(await dubMenu.entries()).toEqual([
					["English", true],
					["English (CC, Translation)", false],
				]);
			});

			test("starts with the sub's dialogue when it only has signs", async () => {
				fake.use([
					{
						extraSubtitles: {
							dub: ["English (English Signs [CR])"],
							sub: ["English (Dialogue)"],
						},
						id: "anikoto",
						languages: ["sub", "dub"],
						locale: "en",
					},
				]);
				subtitleFiles.set(
					"https://anikoto.example/sub/English%20(Dialogue).vtt",
					new Script(300).file(full.onSub),
				);

				expect(await dubMenu.entries()).toEqual([
					["English (Translation)", true],
					["English (CC, Translation)", false],
					["English (Signs)", false],
				]);
			});
		});

		test("keeps the order of other languages, a borrowed one's captions included", async () => {
			fake.use([
				{
					extraSubtitles: {
						dub: ["English", "Arabic"],
						sub: ["German (CC)"],
					},
					id: "anikoto",
					languages: ["sub", "dub"],
					locale: "en",
				},
			]);

			expect(await dubMenu.entries()).toEqual([
				["English", true],
				["English (Translation)", false],
				["German (CC, Translation)", false],
				["Arabic", false],
			]);
		});

		describe("a styled sub", () => {
			beforeEach(() => {
				subtitleFiles.set("https://anikoto.example/en.vtt", dubMenu.typeset(full.file(full.onSub)));
			});

			test("counts an animated sign once, so a dub's dialogue is no signs, as for Though I Am an Inept Villainess episode 11", async () => {
				dubMenu.list(170, 7, ["English"], true);

				expect(await dubMenu.entries()).toEqual([
					["English", true],
					["English (Translation)", false],
				]);
			});

			test("keeps its script on the dub, before the dub's signs", async () => {
				dubMenu.list(100, 12, ["English"], true);
				const { subtitles } = await dubMenu.version();

				expect(
					subtitles.map((track) => [
						track.label,
						track.script && decodeURIComponent(track.script.url),
					]),
				).toEqual([
					[
						"English (Translation)",
						'https://sora.example/v1/streams/token:https://anikoto.example/en.ass@[{"from":0,"offset":0,"rate":0}]',
					],
					["English (Signs)", null],
				]);
			});
		});

		test("follows a saved choice of signs, and of the sub's English", async () => {
			dubMenu.list(100, 12);
			expect(await dubMenu.chosen("English (Signs)")).toBe("English (Signs)");

			dubMenu.list(170, 7);
			expect(await dubMenu.chosen("English (Translation)")).toBe("English (Translation)");
		});
	});

	test("serves burned-in subtitles marked hardsub when no provider has tracks", async () => {
		fake.use([
			{
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				noSubtitles: true,
			},
		]);
		fake.offered = [dub(), sub()];

		const playback = await streams.resolve(request, options, dependencies);
		expect(
			playback.media.map((version) => [
				version.audio,
				version.provider,
				version.hardsub,
				version.subtitles.length,
			]),
		).toEqual([
			["dub", "anikoto", false, 0],
			["sub", "anikoto", true, 0],
		]);
	});

	test("gives a dub its own captions, shown from the start, and signs when the sub's subtitles are burned in, as for As a Reincarnated Aristocrat episode 1", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: ["English (English Signs)", "English (English cc)"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
				noSubtitles: true,
			},
		]);
		fake.offered = [dub(), sub()];

		const playback = await streams.resolve(request, options, dependencies);
		expect(
			playback.media.map((version) => [
				version.audio,
				version.hardsub,
				version.subtitles.map((track) => [track.label, track.default]),
			]),
		).toEqual([
			[
				"dub",
				false,
				[
					["English (CC)", true],
					["English (Signs)", false],
				],
			],
			["sub", true, []],
		]);
	});

	test("serves raw from an English provider and reports no locale", async () => {
		fake.use([
			{
				id: "brazilian",
				languages: ["raw"],
				locale: "pt-BR",
			},
			{
				id: "allmanga",
				languages: ["raw"],
				locale: "en",
			},
		]);
		fake.offered = [
			{
				language: "raw",
				locale: null,
			},
		];

		expect(await fake.versions()).toEqual(["raw/null@allmanga"]);
	});

	test("falls through a failing provider to the next in the same locale", async () => {
		fake.use([
			{
				fails: true,
				id: "anikoto",
				languages: ["dub"],
				locale: "en",
			},
			{
				id: "allmanga",
				languages: ["dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub()];

		expect(await fake.versions()).toEqual(["dub/en@allmanga"]);
	});

	test.each([
		["with a dub", ["sub", "dub"], ["dub/en@anikoto", "sub/en@anikoto"]],
		["without a dub", ["sub"], ["sub/en@anikoto"]],
	] satisfies [string, ContentLanguage[], string[]][])(
		"plays an episode %s while another provider hangs on its list",
		async (_name, languages, versions) => {
			fake.use([
				{
					id: "anikoto",
					languages,
					locale: "en",
				},
				{
					id: "megaplay",
					languages: ["sub", "dub"],
					listDelayMs: 4000,
					locale: "en",
				},
			]);

			const started = performance.now();
			expect(await fake.versions()).toEqual(versions);
			expect(performance.now() - started).toBeLessThan(3000);
		},
	);

	test("waits for a slow list when no other provider has the episode", async () => {
		fake.use([
			{
				id: "megaplay",
				languages: ["sub"],
				listDelayMs: 2500,
				locale: "en",
			},
		]);

		expect(await fake.versions()).toEqual(["sub/en@megaplay"]);
	});

	test("reports playback unavailable when providers list the episode but none can stream it", async () => {
		fake.use([
			{
				fails: true,
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		await expect(streams.resolve(request, options, dependencies)).rejects.toBeInstanceOf(
			PlaybackUnavailableError,
		);
	});

	test("reports the episode missing when no provider in a wanted locale lists it", async () => {
		fake.use([
			{
				id: "brazilian",
				languages: ["dub"],
				locale: "pt-BR",
			},
		]);

		await expect(streams.resolve(request, options, dependencies)).rejects.toBeInstanceOf(
			UnknownEpisodeError,
		);
	});
});

describe("timelineShifts", () => {
	const encodes = {
		dub: [
			{
				format: "hls",
				headers: {},
				mirrors: [],
				quality: "1080p",
				subtitles: [],
				url: "https://a.example/dub.m3u8",
			},
		],
		sub: [
			{
				format: "hls",
				headers: {},
				mirrors: [],
				quality: "1080p",
				subtitles: [],
				url: "https://a.example/sub.m3u8",
			},
		],
	} satisfies Record<string, ProviderVideo[]>;

	test("throws when a playlist cannot be read, rather than taking the encodes as unaligned", async () => {
		const unreadable = {
			...dependencies,
			streamTimeline: () =>
				Promise.reject(new StreamUpstreamError("Upstream could not be reached", null)),
		};

		await expect(timelineShifts(encodes.sub, encodes.dub, unreadable)).rejects.toBeInstanceOf(
			StreamUpstreamError,
		);
	});

	test("finds no shifts for encodes it read that do not align", async () => {
		timelines.set("https://a.example/sub.m3u8", new Encode(1).boundaries);
		timelines.set("https://a.example/dub.m3u8", new Encode(2).boundaries);

		await expect(timelineShifts(encodes.sub, encodes.dub, dependencies)).resolves.toBeNull();
	});
});

describe("streams.resolve deadline", () => {
	test("serves the versions that answered and gives up on the one that hangs", async () => {
		fake.use([
			{
				delayMs: 0,
				id: "anikoto",
				languages: ["sub"],
				locale: "en",
			},
			{
				delayMs: 400,
				id: "slow",
				languages: ["dub"],
				locale: "en",
			},
		]);
		fake.offered = [sub(), dub()];

		const playback = await streams.resolve(
			request,
			{
				...options,
				deadlineMs: 100,
			},
			dependencies,
		);

		expect(playback.media.map((version) => version.audio)).toEqual(["sub"]);
	});

	test("says playback is unavailable, not that the episode is missing, when nothing answers", async () => {
		fake.use([
			{
				delayMs: 400,
				id: "slow",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [sub(), dub()];

		const failure = await streams
			.resolve(
				request,
				{
					...options,
					deadlineMs: 100,
				},
				dependencies,
			)
			.catch((error: Error) => error);

		expect(failure).toBeInstanceOf(PlaybackUnavailableError);

		if (!(failure instanceof PlaybackUnavailableError)) {
			throw new TypeError("Resolving must fail as unavailable");
		}

		expect(failure.attempts[0]?.reason).toContain("no answer within");
	});
});

describe("probeSubtitleLanguages", () => {
	test("stores the languages the versions can show", async () => {
		fake.use([
			{
				extraSubtitles: {
					dub: ["German"],
				},
				id: "anikoto",
				languages: ["sub", "dub"],
				locale: "en",
			},
		]);
		fake.offered = [dub(), sub()];

		expect(await probeSubtitleLanguages(request, dependencies)).toEqual(["de", "en", "pt"]);
		expect(fake.recordedLanguages).toEqual(["de", "en", "pt"]);
	});
});
