import type { PlaylistReader } from "./proxy";

/**
 * A master playlist with one audio rendition per language in `languages`, the
 * first the default, and one variant stream: as MegaPlay serves an episode's
 * sub and dub, or, with none, a stream whose audio comes with its video.
 */
export const master = (languages: readonly string[]) => {
	const renditions = languages.map((language, index) => {
		let preset = "NO";

		if (index === 0) {
			preset = "YES";
		}

		return `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="${language}",DEFAULT=${preset},LANGUAGE="${language}",URI="audio/${language}/index.m3u8"`;
	});

	let audio = "";

	if (languages.length > 0) {
		audio = ',AUDIO="aac"';
	}

	return [
		"#EXTM3U",
		...renditions,
		`#EXT-X-STREAM-INF:BANDWIDTH=5500000${audio}`,
		"index-f1.m3u8",
	].join("\n");
};

/**
 * The master playlist MegaPlay served for Solo Leveling episode 1's sub and
 * dub on 2026-12-13: an audio playlist per language, Japanese the default,
 * and variants that carry only video.
 */
export const multiAudioMaster = [
	"#EXTM3U",
	'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="German",DEFAULT=NO,AUTOSELECT=NO,LANGUAGE="de",CHANNELS="2",URI="audio/de/index.m3u8"',
	'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Japanese",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="ja",CHANNELS="2",URI="audio/ja/index.m3u8"',
	'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",DEFAULT=NO,AUTOSELECT=NO,LANGUAGE="en",CHANNELS="2",URI="audio/en/index.m3u8"',
	'#EXT-X-STREAM-INF:BANDWIDTH=5500000,RESOLUTION=1920x1080,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aac",NAME="1080p"',
	"index-f1.m3u8",
	'#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aac",NAME="720p"',
	"index-f2.m3u8",
	'#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aac",NAME="480p"',
	"index-f3.m3u8",
	"",
].join("\n");

/** Playlists served by URL, a reader of them, and what it was asked for. */
export class Playlists {
	readonly requested: string[] = [];
	/** The mirrors each URL was asked for with. */
	readonly mirrors = new Map<string, string[]>();
	readonly #playlists: Record<string, string>;

	constructor(playlists: Record<string, string>) {
		this.#playlists = playlists;
	}

	read: PlaylistReader = (url, _headers, options) => {
		this.requested.push(url);
		this.mirrors.set(url, options?.mirrors ?? []);
		const content = this.#playlists[url];

		if (content === undefined) {
			return Promise.reject(new Error(`${url} is not served`));
		}

		return Promise.resolve({
			content,
			url,
		});
	};
}
