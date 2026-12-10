import { formatTimestamp } from "../subtitles/vtt";

/** A made-up episode script of distinct lines, too long to mistake for each other. */
export class Script {
	readonly lines: string[];

	/** When the sub's English shows the first line, in seconds. */
	readonly #first = 10;

	/** How far apart the sub's English shows lines, in seconds. */
	readonly #gap = 6;

	constructor(length = 40) {
		this.lines = Array.from(
			{
				length,
			},
			(_, index) => `Line number ${index} of the episode`,
		);
	}

	/** When the sub's English shows line `index`; bound, to pass as is. */
	readonly onSub = (index: number) => this.#first + index * this.#gap;

	/**
	 * A WebVTT file of the script, each line shown for 3 s from `start` of its
	 * index and written as `write` sets it.
	 */
	file(start: (index: number) => number, write = (line: string) => line) {
		return [
			"WEBVTT",
			...this.lines.map(
				(line, index) =>
					`${formatTimestamp(start(index))} --> ${formatTimestamp(start(index) + 3)}\n${write(line)}`,
			),
		].join("\n\n");
	}
}
