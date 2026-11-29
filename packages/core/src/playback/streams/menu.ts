import type { PlaybackSubtitle } from "../../models/playback";
import { isServedSubtitle } from "../providers/registry";
import type { SubtitleKind } from "./subtitle-kind";

/** A version's subtitle tracks, as a player lists them. */
export class Menu {
	readonly #subtitles: PlaybackSubtitle[];

	constructor(subtitles: PlaybackSubtitle[]) {
		this.#subtitles = subtitles;
	}

	/**
	 * Adds a track's kind or alternate designation to its label, inside any
	 * parentheses it already has: `English (CC)`, `Portuguese (Brazil, CC)`.
	 */
	static qualify(label: string, qualifier: string) {
		if (label.endsWith(")")) {
			return `${label.slice(0, -1)}, ${qualifier})`;
		}

		return `${label} (${qualifier})`;
	}

	/**
	 * The tracks sorted for the menu of a version with `audio`, English first,
	 * then by how close each is to what is said, then by label, with the
	 * first, when English, marked as the one a player shows from the start.
	 * Tracks that share a label are told apart as `English (Alternate)`,
	 * `English (Alternate 2)` and so on.
	 */
	ordered(audio: "sub" | "dub") {
		/**
		 * Each kind's place in a subtitle menu, by how much of what is said it
		 * carries. A dub's own captions write down its speech, while its dialogue is
		 * the sub's translation moved onto its timeline, so they come first on a dub.
		 * A track AI made comes after those a person wrote of what is said: on a
		 * dub it transcribes the speech with mistakes, on a sub it is a machine
		 * translation. Signs carry no speech. An unclear kind counts as dialogue.
		 */
		const kindRanks: Record<"sub" | "dub", Record<SubtitleKind | "generated", number>> = {
			dub: {
				captions: 0,
				dialogue: 1,
				generated: 2,
				signs: 3,
			},
			sub: {
				captions: 1,
				dialogue: 0,
				generated: 3,
				signs: 2,
			},
		};

		const ranks = kindRanks[audio];
		const named = new Map<string, number>();

		const rank = (track: PlaybackSubtitle) => {
			if (track.generated) {
				return ranks.generated;
			}

			return ranks[track.kind ?? "dialogue"];
		};

		return this.#subtitles
			.toSorted(
				(left, right) =>
					Number(isServedSubtitle(right)) - Number(isServedSubtitle(left)) ||
					rank(left) - rank(right) ||
					left.label.localeCompare(right.label),
			)
			.map((track, index) => {
				const count = (named.get(track.label) ?? 0) + 1;
				named.set(track.label, count);

				let { label } = track;

				if (count === 2) {
					label = Menu.qualify(track.label, "Alternate");
				} else if (count > 2) {
					label = Menu.qualify(track.label, `Alternate ${count - 1}`);
				}

				return {
					...track,
					default: index === 0 && isServedSubtitle(track),
					label,
				};
			});
	}
}
