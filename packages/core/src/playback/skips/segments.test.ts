import { describe, expect, test } from "bun:test";

import { MissingAudioError } from "../proxy/playlist";
import { multiAudioMaster, Playlists } from "../proxy/playlist.fixture";
import { audio } from "./segments";

const masterUrl = "https://fetch1.example/anime/show/episode/master.m3u8";

const video = {
	headers: {},
	url: masterUrl,
};

/** An audio playlist as MegaPlay serves one: segments on another host, named as images. */
const disguisedAudio = [
	"#EXTM3U",
	"#EXT-X-VERSION:3",
	"#EXT-X-TARGETDURATION:4",
	"#EXT-X-PLAYLIST-TYPE:VOD",
	"#EXTINF:4.010667,",
	"https://segments.example/anime/show/episode/audio/ja/seg-00000.txt?t=1",
	"#EXTINF:3.989333,",
	"https://segments.example/anime/show/episode/audio/ja/seg-00001.png?t=1",
	"#EXT-X-ENDLIST",
].join("\n");

describe("audio", () => {
	test("reads the original language's playlist of a master with one per language", async () => {
		const playlists = new Playlists({
			"https://fetch1.example/anime/show/episode/audio/ja/index.m3u8": disguisedAudio,
			[masterUrl]: multiAudioMaster,
		});

		expect(
			await audio(video, {
				read: playlists.read,
			}),
		).toEqual({
			initialization: null,
			playlistUrl: "https://fetch1.example/anime/show/episode/audio/ja/index.m3u8",
			segments: [
				{
					end: 4.010667,
					start: 0,
					url: "https://segments.example/anime/show/episode/audio/ja/seg-00000.txt?t=1",
				},
				{
					end: 8,
					start: 4.010667,
					url: "https://segments.example/anime/show/episode/audio/ja/seg-00001.png?t=1",
				},
			],
		});
		expect(playlists.requested).toEqual([
			masterUrl,
			"https://fetch1.example/anime/show/episode/audio/ja/index.m3u8",
		]);
	});

	test("reads the language asked for", async () => {
		const playlists = new Playlists({
			"https://fetch1.example/anime/show/episode/audio/en/index.m3u8": disguisedAudio,
			[masterUrl]: multiAudioMaster,
		});

		const { playlistUrl } = await audio(video, {
			language: "en",
			read: playlists.read,
		});

		expect(playlistUrl).toBe("https://fetch1.example/anime/show/episode/audio/en/index.m3u8");
	});

	test("refuses a language the video has no audio in", async () => {
		const playlists = new Playlists({
			[masterUrl]: multiAudioMaster,
		});

		await expect(
			audio(video, {
				language: "fr",
				read: playlists.read,
			}),
		).rejects.toBeInstanceOf(MissingAudioError);
	});

	test("reads the lowest variant of a master whose audio comes with the video", async () => {
		const playlists = new Playlists({
			"https://fetch1.example/anime/show/episode/720/index.m3u8": [
				"#EXTM3U",
				"#EXTINF:6.0,",
				"seg-0.ts",
				"#EXTINF:4.5,",
				"seg-1.ts",
				"#EXT-X-ENDLIST",
			].join("\n"),
			[masterUrl]: [
				"#EXTM3U",
				"#EXT-X-STREAM-INF:BANDWIDTH=2200000,RESOLUTION=1920x1080",
				"1080/index.m3u8",
				"#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1280x720",
				"720/index.m3u8",
			].join("\n"),
		});

		expect(
			await audio(video, {
				read: playlists.read,
			}),
		).toEqual({
			initialization: null,
			playlistUrl: "https://fetch1.example/anime/show/episode/720/index.m3u8",
			segments: [
				{
					end: 6,
					start: 0,
					url: "https://fetch1.example/anime/show/episode/720/seg-0.ts",
				},
				{
					end: 10.5,
					start: 6,
					url: "https://fetch1.example/anime/show/episode/720/seg-1.ts",
				},
			],
		});
	});

	test("reads an audio playlist on another host, with the master's host as its mirror", async () => {
		const playlists = new Playlists({
			"https://audio.example/anime/show/episode/ja.m3u8": disguisedAudio,
			[masterUrl]: [
				"#EXTM3U",
				'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",LANGUAGE="ja",DEFAULT=YES,URI="https://audio.example/anime/show/episode/ja.m3u8"',
				'#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO="aac"',
				"index-f3.m3u8",
			].join("\n"),
		});

		await audio(video, {
			read: playlists.read,
		});

		expect(playlists.mirrors.get("https://audio.example/anime/show/episode/ja.m3u8")).toEqual([
			"https://fetch1.example/anime/show/episode/ja.m3u8",
		]);
	});

	test("reads a fragmented MP4 audio playlist's initialization section first", async () => {
		const playlists = new Playlists({
			"https://fetch1.example/anime/show/episode/audio/ja/index.m3u8": [
				"#EXTM3U",
				'#EXT-X-MAP:URI="init.mp4"',
				"#EXTINF:4.0,",
				"seg-0.m4s",
				"#EXT-X-ENDLIST",
			].join("\n"),
			[masterUrl]: multiAudioMaster,
		});

		const { initialization } = await audio(video, {
			read: playlists.read,
		});

		expect(initialization).toBe("https://fetch1.example/anime/show/episode/audio/ja/init.mp4");
	});

	test("refuses encrypted audio", async () => {
		const playlists = new Playlists({
			"https://fetch1.example/anime/show/episode/audio/ja/index.m3u8": [
				"#EXTM3U",
				'#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
				"#EXTINF:4.0,",
				"seg-0.ts",
				"#EXT-X-ENDLIST",
			].join("\n"),
			[masterUrl]: multiAudioMaster,
		});

		await expect(
			audio(video, {
				read: playlists.read,
			}),
		).rejects.toThrow("The stream is encrypted");
	});

	test("reads through an audio playlist that is itself a master playlist", async () => {
		const playlists = new Playlists({
			"https://fetch1.example/anime/show/episode/audio/ja/128k/index.m3u8": disguisedAudio,
			"https://fetch1.example/anime/show/episode/audio/ja/index.m3u8": [
				"#EXTM3U",
				"#EXT-X-STREAM-INF:BANDWIDTH=128000",
				"128k/index.m3u8",
			].join("\n"),
			[masterUrl]: multiAudioMaster,
		});

		const { playlistUrl } = await audio(video, {
			read: playlists.read,
		});

		expect(playlistUrl).toBe("https://fetch1.example/anime/show/episode/audio/ja/128k/index.m3u8");
	});

	test("gives up on master playlists that point at each other", async () => {
		const loop = ["#EXTM3U", "#EXT-X-STREAM-INF:BANDWIDTH=800000", "master.m3u8"].join("\n");

		const playlists = new Playlists({
			[masterUrl]: loop,
		});

		await expect(
			audio(video, {
				read: playlists.read,
			}),
		).rejects.toThrow("The stream's playlists nest too deep");
	});
});
