import type { ProviderVideo } from "../providers/provider";
import { readSubtitle } from "../proxy/proxy";
import { cleanWebVtt } from "../proxy/subtitle";
import { playlistHostMirrors } from "../proxy/upstream";
import { readCues } from "../subtitles/vtt";
import type { Cue } from "../subtitles/vtt";
import { subtitleKind } from "./subtitle-kind";
import type { SubtitleKind } from "./subtitle-kind";

/** What reading a subtitle track found. */
export interface ReadTrack {
	kind: SubtitleKind | null;
	/**
	 * Its cues as a viewer is shown them (see `cleanWebVtt`), or `null` when it
	 * is no WebVTT file or could not be read.
	 */
	cues: Cue[] | null;
}

export const readTracks = async (
	videos: ProviderVideo[],
	read: typeof readSubtitle = readSubtitle,
) => {
	const tracks = new Map<
		string,
		{
			label: string;
			format: string | null;
			video: ProviderVideo;
		}
	>();

	for (const video of videos) {
		for (const track of video.subtitles) {
			tracks.set(track.url, {
				format: track.format,
				label: track.label,
				video,
			});
		}
	}

	const found = await Promise.all(
		[...tracks].map(async ([url, { label, format, video }]): Promise<[string, ReadTrack]> => {
			let content: string | null = null;

			if (format === "vtt") {
				content = await read(
					url,
					video.headers,
					playlistHostMirrors(url, video.url, video.mirrors),
				);
			}

			let cues: Cue[] | null = null;

			if (content !== null) {
				cues = readCues(cleanWebVtt(content));
			}

			return [
				url,
				{
					cues,
					kind: subtitleKind(label, content),
				},
			];
		}),
	);

	return new Map(found);
};
