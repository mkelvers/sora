import { describe, expect, test } from "bun:test";

import { Script } from "./ass";

// The start of Solo Leveling episode 1's Crunchyroll script, as MegaPlay ships it.
const soloLeveling = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Gandhi Sans,75,&H00FFFFFF,&H000000FF,&H00000000,&HA0000000,-1,0,0,0,100,100,0,0,1,3.6,1.5,2,225,225,55,1
Style: OP - ENG,Oxanium SemiBold,70,&H00FFFFFF,&H0059EDFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,2,10,10,45,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:11.29,0:00:13.21,Default,First Mate,0,0,0,,Captain, we should be in this fight.
Comment: 0,0:00:12.00,0:00:13.00,Default,,0,0,0,,Kept as it is
Dialogue: 0,0:00:13.63,0:00:15.67,Default,Captain,0,0,0,,You know there'd be no point.
Dialogue: 0,0:22:05.98,0:22:15.99,OP - ENG,,0,0,0,,{\\an7\\blur1\\p1\\pos(0,940)}m 2 0 l 1920 0 1920 160 0 160`;

describe("Script fonts", () => {
	test("names the fonts its styles use, lowercased", () => {
		expect(new Script(soloLeveling).fonts).toEqual(new Set(["gandhi sans", "oxanium semibold"]));
	});

	test("adds the fonts its lines switch to, without the @ that sets one vertically", () => {
		const script = `${soloLeveling}
Dialogue: 0,0:01:00.00,0:01:02.00,Default,,0,0,0,,{\\fnDEATH FONT ver1.0\\b1}Kira{\\fn@Calibri}`;

		expect(new Script(script).fonts).toEqual(
			new Set(["gandhi sans", "oxanium semibold", "death font ver1.0", "calibri"]),
		);
	});

	test("leaves out the fonts of styles no line uses, unless a line resets to one", () => {
		const script = soloLeveling.replace(
			"Style: OP - ENG",
			"Style: Unused,Comic Sans MS,70,&H00FFFFFF,&H0059EDFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,2,10,10,45,1\nStyle: Sign,Cabin,70,&H00FFFFFF,&H0059EDFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,2,10,10,45,1\nStyle: OP - ENG",
		);

		expect(new Script(script).fonts).toEqual(new Set(["gandhi sans", "oxanium semibold"]));
		expect(
			new Script(`${script}
Dialogue: 0,0:01:00.00,0:01:02.00,Default,,0,0,0,,Then{\\rSign} a sign`).fonts,
		).toEqual(new Set(["gandhi sans", "oxanium semibold", "cabin"]));
	});

	test("takes the default style's font for a line whose style is missing", () => {
		const script = soloLeveling.replace(
			"Style: OP - ENG,Oxanium SemiBold",
			"Style: Song,Oxanium SemiBold",
		);

		expect(new Script(script).fonts).toEqual(new Set(["gandhi sans"]));
	});
});

describe("Script retime", () => {
	test("moves each line by the shift where it starts, its text and other lines untouched", () => {
		expect(
			new Script(soloLeveling).retime([
				{
					from: 0,
					offset: 2,
					rate: 0,
				},
			]),
		).toBe(
			soloLeveling
				.replace("0:00:11.29,0:00:13.21", "0:00:13.29,0:00:15.21")
				.replace("0:00:13.63,0:00:15.67", "0:00:15.63,0:00:17.67")
				.replace("0:22:05.98,0:22:15.99", "0:22:07.98,0:22:17.99"),
		);
	});

	test("keeps the start's shift for a line's end, so an animated sign's frames stay joined", () => {
		const frames = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,{\\pos(10,10)}Sign
Dialogue: 0,0:00:10.00,0:00:11.00,Default,,0,0,0,,{\\pos(12,10)}Sign`;

		expect(
			new Script(frames).retime([
				{
					from: 0,
					offset: 1,
					rate: 0,
				},
				{
					from: 9.5,
					offset: 3,
					rate: 0,
				},
			]),
		).toBe(`[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:10.00,0:00:11.00,Default,,0,0,0,,{\\pos(10,10)}Sign
Dialogue: 0,0:00:13.00,0:00:14.00,Default,,0,0,0,,{\\pos(12,10)}Sign`);
	});

	test("applies a shift's rate and rounds to centiseconds", () => {
		const moved = new Script(soloLeveling).retime([
			{
				from: 0,
				offset: -12,
				rate: 0.04,
			},
		]);

		expect(moved).toContain(
			"Dialogue: 0,0:00:02.18,0:00:04.30,Default,Captain,0,0,0,,You know there'd be no point.",
		);
	});

	test("drops a line that would start before the video", () => {
		const moved = new Script(soloLeveling).retime([
			{
				from: 0,
				offset: -12,
				rate: 0,
			},
		]);

		expect(moved).not.toContain("Captain, we should be in this fight.");
		expect(moved).toContain("Kept as it is");
	});

	test("refuses a script whose events name no start and end, rather than leave its lines on the sub's timing", () => {
		const script = soloLeveling.replace(
			"Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
			"",
		);

		expect(() =>
			new Script(script).retime([
				{
					from: 0,
					offset: 2,
					rate: 0,
				},
			]),
		).toThrow("The script's events name no start and end to move");
	});
});
