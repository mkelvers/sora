import { describe, expect, test } from "bun:test";

import { aboutLength, fuzzyDate, placeholder, plain, synopsis } from "./text";

describe("plain", () => {
	test("converts line breaks, strips tags, and decodes entities", () => {
		expect(plain("A <i>quiet</i> journey.<br><br>Frieren &amp; Fern&#39;s story.")).toBe(
			"A quiet journey.\n\nFrieren & Fern's story.",
		);
	});

	test("decodes every named code, accented letters and symbols included", () => {
		expect(plain("Pok&eacute;mon Mystery Dungeon &amp; Wei&szlig; Survive at 30&deg;")).toBe(
			"Pokémon Mystery Dungeon & Weiß Survive at 30°",
		);
	});

	test("keeps an ampersand that starts no code", () => {
		expect(plain("An R&D team at AT&T; released on BD&DVD")).toBe(
			"An R&D team at AT&T; released on BD&DVD",
		);
	});

	test("removes a trailing source attribution", () => {
		expect(plain("An elf mage outlives her party.\n\n(Source: Crunchyroll)")).toBe(
			"An elf mage outlives her party.",
		);
	});

	test("keeps parenthetical text that is not an attribution", () => {
		expect(plain("Season two (final part)")).toBe("Season two (final part)");
	});
});

describe("synopsis", () => {
	test("runs one paragraph of whole sentences up to the length it is given", () => {
		const text =
			"Socially inept, Koyuki keeps a wall between herself and other people.\n<BR><BR>\nThen she meets Minato, a boy who keeps closing the distance.\n<BR><BR>\n(Source: Margaret, translated)";

		expect(synopsis(text, aboutLength)).toBe(
			"Socially inept, Koyuki keeps a wall between herself and other people. Then she meets Minato, a boy who keeps closing the distance.",
		);
		expect(synopsis(text, 80)).toBe(
			"Socially inept, Koyuki keeps a wall between herself and other people.",
		);
	});

	test("keeps a text that already fits", () => {
		const text =
			"Corporate worker Mikami Satoru is stabbed by a random killer, and is reborn to an alternate world. But he turns out to be reborn a slime!";

		expect(synopsis(text)).toBe(text);
	});

	test("keeps the opening sentences that fit and drops the rest", () => {
		expect(
			synopsis(
				"Six months have passed since the polar opposite classmates Miyu Suzuki and Yuusuke Tani started dating. Through spending time together along with their friends from school, the two have been happier than ever. As the year nears its end, the new couple plans to celebrate Christmas and the New Year together, making memories for years to come.<br>\n<br>\nMeanwhile, Miyu and Yuusuke's friends Shuuji Taira and Kentarou Yamada are puzzled by their own situations.<br>\n<br>\n(Source: MAL Rewrite)",
			),
		).toBe(
			"Six months have passed since the polar opposite classmates Miyu Suzuki and Yuusuke Tani started dating. Through spending time together along with their friends from school, the two have been happier than ever.",
		);
	});

	test("drops part labels and everything after the source", () => {
		expect(
			synopsis(
				"<strong>OVA 1:</strong><br>\nRimuru holds a sumo tournament.<br>\n<br>\n(Source: Crunchyroll)<br>\n<br>\n<i>Note: Bundled with the 12th manga volume.</i>",
			),
		).toBe("Rimuru holds a sumo tournament.");
	});

	test("drops a leading note and a sentence that only names the release", () => {
		expect(
			synopsis(
				"<i>Note: Included in the first Blu-ray volume.</i><br><br>The second season of <i>Frieren</i>.<br><br>Frieren travels north with Fern and Stark.",
			),
		).toBe("Frieren travels north with Fern and Stark.");
	});

	test("keeps an initial within its sentence", () => {
		expect(synopsis("Agent J. Smith returns. He is tired.")).toBe(
			"Agent J. Smith returns. He is tired.",
		);
	});

	test("keeps a title within its sentence", () => {
		const roujinZ =
			"Mr. Takazawa, an elderly invalid who is cared for at his home by Haruko, a young nursing student, is chosen by the Japanese Ministry of Public Welfare to test the Z-001, a computerized hospital bed with robotic features that allegedly displays more efficiency and skills than any human nurse, but Haruko mistrusts a machine unable to consider human feelings.";

		expect(synopsis(roujinZ, aboutLength)).toBe(roujinZ);
		expect(synopsis(roujinZ)).toBe(
			"Mr. Takazawa, an elderly invalid who is cared for at his home by Haruko, a young nursing student, is chosen by the Japanese Ministry of Public Welfare to test the Z-001, a computerized hospital bed with robotic features that allegedly displays more efficiency and skills than any human nurse, but Haruko mistrusts a…",
		);
	});

	test("drops a sentence that does not fit rather than stop at its abbreviation", () => {
		expect(
			synopsis(
				"After reconciling with Dr. Xeno, Senkuu Ishigami is close to realizing his long-held dream: the space mission to the Moon is finally underway. While Dr. Xeno begins the development of their rocket's engine, Senkuu's team continues navigating through continents and seas in search of essential resources and people to assemble the necessary infrastructure for the mission as well as revive the entire human population.",
			),
		).toBe(
			"After reconciling with Dr. Xeno, Senkuu Ishigami is close to realizing his long-held dream: the space mission to the Moon is finally underway.",
		);
		expect(synopsis("The demon sword Shiryuu (lit. Death Dragon) is crushed.", 40)).toBe(
			"The demon sword Shiryuu (lit. Death…",
		);
	});

	test("ends a sentence at a word that only looks like an abbreviation", () => {
		expect(synopsis("The rhythm game has been green-lit. The idols rehearse.", 40)).toBe(
			"The rhythm game has been green-lit.",
		);
	});

	test("cuts a first sentence too long on its own at a word", () => {
		const result = synopsis(`${"word ".repeat(100).trim()}.`);
		expect(result.endsWith("word…")).toBe(true);
		expect(result.length).toBeLessThanOrEqual(320);
	});
});

describe("placeholder", () => {
	test("matches a sentence that only names the release", () => {
		expect(placeholder.test("Part 3 of Tensei Shitara Slime Datta Ken 4th Season.")).toBe(true);
		expect(placeholder.test("The second season of Witch Watch.")).toBe(true);
		expect(placeholder.test("Second season of Nezumi-kun no Chokki (TV)")).toBe(true);
		expect(placeholder.test("Sequel to Tokyo Revengers: Tenjiku-hen.")).toBe(true);
		expect(placeholder.test("Continuation of Frieren")).toBe(true);
		expect(placeholder.test("Adaptation of the light novel.")).toBe(true);
	});

	test("leaves a story alone", () => {
		expect(placeholder.test("The second season of the war begins. Rimuru marches out.")).toBe(
			false,
		);
		expect(placeholder.test("Rimuru becomes a Demon Lord.")).toBe(false);
		expect(placeholder.test("Sequel to the war, Rimuru rules. He wins.")).toBe(false);
	});
});

describe("fuzzyDate", () => {
	test("uses the most precise prefix available", () => {
		expect(
			fuzzyDate({
				day: 29,
				month: 9,
				year: 2023,
			}),
		).toBe("2023-09-29");
		expect(
			fuzzyDate({
				day: null,
				month: 9,
				year: 2023,
			}),
		).toBe("2023-09");
		expect(
			fuzzyDate({
				day: null,
				month: null,
				year: 2023,
			}),
		).toBe("2023");
		expect(
			fuzzyDate({
				day: 29,
				month: 9,
				year: null,
			}),
		).toBeNull();
	});
});
