import { describe, expect, test } from "bun:test";

import { ShowTitles } from "./continued-show";

describe("ShowTitles", () => {
	test("covers a later season in whichever language it is titled", () => {
		const show = new ShowTitles([
			["Ao no Hako", "Blue Box", "アオのハコ"],
			["Ao no Hako Season 2", "Blue Box Season 2", "アオのハコ Season 2"],
		]);

		expect(show.cover(["Ao no Hako Season 3", null, null])).toBe(true);
		expect(show.cover([null, "Blue Box Season 3", null])).toBe(true);
		expect(show.cover([null, null, null])).toBe(false);
	});

	test("covers a later season when only the last one's numbering tells them apart", () => {
		const show = new ShowTitles([["Lord of Mysteries Season 1", null, null]]);

		expect(show.cover(["Lord of Mysteries Season 2", null, null])).toBe(true);
	});

	test("covers a new subtitle when the show's own seasons differ by theirs", () => {
		const show = new ShowTitles([
			["Honzuki no Gekokujou: Shisho ni Naru Tame ni wa", null, null],
			["Honzuki no Gekokujou: Ryoushu no Youjo", null, null],
		]);

		expect(show.cover(["Honzuki no Gekokujou: Kizoku-in no Jishou Tosho Iin", null, null])).toBe(
			true,
		);
	});

	test("does not take a lone entry's name before its subtitle for the show's", () => {
		const show = new ShowTitles([["Gall Force: Chikyuu Shou", null, null]]);

		expect(show.cover(["Gall Force: New Era", null, null])).toBe(false);
	});

	test("does not cover another show that AniList lists as its sequel", () => {
		const show = new ShowTitles([["Souten no Ken", "Fist of the Blue Sky", "蒼天の拳"]]);

		expect(show.cover(["Hokuto no Ken", "Fist of the North Star", "北斗の拳"])).toBe(false);
	});

	test("does not cover a remake told apart by its year", () => {
		const show = new ShowTitles([["BONOBONO", "Bonobono", "ぼのぼの"]]);

		expect(show.cover(["BONOBONO (2016)", "Bono Bono (2016)", null])).toBe(false);
	});
});
