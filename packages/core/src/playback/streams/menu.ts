import type { PlaybackSubtitle } from "../../models/playback";
import { isServedSubtitle } from "../providers/registry";
import type { SubtitleKind } from "./subtitle-kind";

export class Menu {
	readonly #subtitles: PlaybackSubtitle[];
	readonly #borrowed: Set<PlaybackSubtitle>;

	/** `borrowed` are another version's tracks, offered beside this one's own. */
	constructor(own: PlaybackSubtitle[], borrowed: PlaybackSubtitle[] = []) {
		this.#subtitles = [...own, ...borrowed];
		this.#borrowed = new Set(borrowed);
	}

	static qualify(label: string, qualifier: string) {
		if (label.endsWith(")")) {
			return `${label.slice(0, -1)}, ${qualifier})`;
		}

		return `${label} (${qualifier})`;
	}

	ordered(audio: "sub" | "dub") {
		/**
		 * Each kind's place in a subtitle menu, by how much of what is said it
		 * carries. A dub's own captions write down its speech, so they come first on a dub.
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

			// They do not write down the dub's speech, so its own dialogue comes first.
			const subCaptions = audio === "dub" && this.#borrowed.has(track) && track.kind === "captions";

			if (subCaptions) {
				return ranks.dialogue;
			}

			return ranks[track.kind ?? "dialogue"];
		};

		const borrowedEnglish = (track: PlaybackSubtitle) =>
			Number(isServedSubtitle(track) && this.#borrowed.has(track));

		return this.#subtitles
			.toSorted(
				(left, right) =>
					Number(isServedSubtitle(right)) - Number(isServedSubtitle(left)) ||
					rank(left) - rank(right) ||
					borrowedEnglish(left) - borrowedEnglish(right) ||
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
