import { StreamUpstreamError } from "../proxy/upstream-error";
import type { ReadTrack } from "../streams/subtitle-tracks";
import type { ListeningDependencies } from "./listen";

/**
 * An episode `hearDub` listens to, whose sub carries one English dialogue
 * track and whose dub says each of its lines when it shows.
 */
export class FakeEpisode {
	/** How many lines the sub's track has, or `null` when it cannot be read. */
	lines: number | null = 50;
	hasDubDialogue = false;
	/** Whether the sub also carries, listed first, a track of signs and songs whose kind is unclear. */
	songs = false;
	/** Whether the two encodes' playlists can be read to align their pictures. */
	playlistsReadable = true;
	/** Whether the dub's audio was downloaded. */
	downloaded = false;
	/** What was done for it, in order. */
	readonly steps: ("resolved" | "waited" | "downloaded")[] = [];
	/** The signal whisper.cpp was given to give up on hearing the audio. */
	heardWith: AbortSignal | undefined;

	readonly dependencies: ListeningDependencies = {
		readAudio: () => {
			this.downloaded = true;
			this.steps.push("downloaded");

			return Promise.resolve({
				downloaded: 1000,
				missingSeconds: 0,
				wav: new Uint8Array(),
			});
		},
		readTracks: () =>
			Promise.resolve(
				new Map<string, ReadTrack>([
					[
						"https://a.example/songs.vtt",
						{
							cues: Array.from(
								{
									length: 60,
								},
								(_, index) => ({
									end: index * 3 + 2,
									start: index * 3,
									text: `Lyrics nobody speaks, verse ${index}`,
								}),
							),
							kind: null,
						},
					],
					[
						"https://a.example/sub.vtt",
						{
							cues: this.#cues(),
							kind: "dialogue",
						},
					],
				]),
			),
		subAndDub: () => {
			this.steps.push("resolved");

			return Promise.resolve({
				dub: [
					{
						format: "hls" as const,
						headers: {},
						quality: "1080p" as const,
						subtitles: [],
						url: "https://a.example/dub.m3u8",
					},
				],
				hasDubDialogue: this.hasDubDialogue,
				sub: [
					{
						format: "hls" as const,
						headers: {},
						quality: "1080p" as const,
						subtitles: [
							{
								format: "vtt" as const,
								label: "English (Signs & Songs)",
								language: "en",
								url: "https://a.example/songs.vtt",
							},
							{
								format: "vtt" as const,
								label: "English (Dialogue)",
								language: "en",
								url: "https://a.example/sub.vtt",
							},
						].filter((track) => this.songs || track.label !== "English (Signs & Songs)"),
						url: "https://a.example/sub.m3u8",
					},
				],
			});
		},
		timelineShifts: () => {
			if (!this.playlistsReadable) {
				return Promise.reject(new StreamUpstreamError("Upstream could not be reached", null));
			}

			return Promise.resolve(null);
		},
		untilAllowed: () => {
			this.steps.push("waited");

			return Promise.resolve();
		},
		whisper: {
			transcribe: (_wav, signal) => {
				this.heardWith = signal;

				return Promise.resolve(
					(this.#cues() ?? []).flatMap((cue) =>
						cue.text.split(" ").map((text, index) => ({
							end: cue.start + (index + 1) * 0.3,
							start: cue.start + index * 0.3,
							text,
						})),
					),
				);
			},
		},
	};

	/** The track's cues, a line every three seconds, or `null` when it cannot be read. */
	#cues() {
		if (this.lines === null) {
			return null;
		}

		return Array.from(
			{
				length: this.lines,
			},
			(_, index) => ({
				end: index * 3 + 2,
				start: index * 3,
				text: `Line number ${index} is said right here`,
			}),
		);
	}
}
