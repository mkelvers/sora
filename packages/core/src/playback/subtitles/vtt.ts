import { defined } from "@sora/shared";

/** One cue of a WebVTT file, with its text stripped of markup. */
export interface Cue {
	start: number;
	end: number;
	text: string;
}

const timing = /^(?<start>\S+)\s+-->\s+(?<end>\S+)(?<settings>.*)$/mu;

export const parseTimestamp = (value: string) => {
	const parts =
		/^(?:(?<hours>\d+):)?(?<minutes>\d{2}):(?<seconds>\d{2})\.(?<milliseconds>\d{3})$/u.exec(value);

	if (!parts) {
		return null;
	}

	const [, hours = "0", minutes, seconds, milliseconds] = parts;

	return (
		Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(milliseconds) / 1000
	);
};

export const formatTimestamp = (seconds: number) => {
	const milliseconds = Math.round(seconds * 1000);
	const hours = String(Math.floor(milliseconds / 3_600_000)).padStart(2, "0");
	const minutes = String(Math.floor(milliseconds / 60_000) % 60).padStart(2, "0");
	const wholeSeconds = String(Math.floor(milliseconds / 1000) % 60).padStart(2, "0");
	const fraction = String(milliseconds % 1000).padStart(3, "0");

	return `${hours}:${minutes}:${wholeSeconds}.${fraction}`;
};

export const splitBlocks = (content: string) => content.split(/\r?\n\r?\n/u);

export const readTiming = (block: string) => {
	const match = timing.exec(block);
	const start = match && parseTimestamp(defined(match[1]));
	const end = match && parseTimestamp(defined(match[2]));

	const malformed = !match || start === null || end === null;

	if (malformed) {
		return null;
	}

	return {
		end,
		settings: defined(match[3]),
		start,
	};
};

export const writeTiming = (block: string, start: number, end: number) => {
	const settings = timing.exec(block)?.[3] ?? "";

	return block.replace(timing, `${formatTimestamp(start)} --> ${formatTimestamp(end)}${settings}`);
};

export const readCues = (content: string) => {
	const cues: Cue[] = [];

	for (const block of splitBlocks(content)) {
		const cue = readTiming(block);

		if (!cue) {
			continue;
		}

		const lines = block.split(/\r?\n/u);

		const text = lines
			.slice(lines.findIndex((line) => line.includes("-->")) + 1)
			.join(" ")
			.replaceAll(/<[^>]*>|\{\\[^}]*\}/gu, "")
			.replaceAll(/\s+/gu, " ")
			.trim();

		if (text) {
			cues.push({
				end: cue.end,
				start: cue.start,
				text,
			});
		}
	}

	return cues;
};
