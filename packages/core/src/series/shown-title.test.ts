import { describe, expect, test } from "bun:test";

import { ShownTitle } from "./shown-title";
import type { TitleSources } from "./shown-title";

/** An entry with nothing known of it but `known`. */
class Entry {
	readonly #known: Partial<TitleSources>;

	constructor(known: Partial<TitleSources>) {
		this.#known = known;
	}

	get title() {
		return new ShownTitle({
			english: null,
			native: null,
			predecessors: 0,
			relatives: [],
			romaji: null,
			synonyms: [],
			tmdb: null,
			...this.#known,
		}).text;
	}
}

const blueBox = {
	native: "アオのハコ Season 3",
	predecessors: 2,
	relatives: ["Blue Box", "Blue Box Season 2"],
	romaji: "Ao no Hako Season 3",
	synonyms: ["Blue Box Season 3", "Ao no Hako 3rd Season", "アオのハコ 第3期"],
};

describe("ShownTitle", () => {
	test("is AniList's English title, then the romaji one, then the native one", () => {
		const titles = {
			native: "すだちの魔王城",
			romaji: "Sudachi no Maoujou",
		};

		expect(
			new Entry({
				...titles,
				english: "The Fledgling Demon Lord's Starter Shop",
			}).title,
		).toBe("The Fledgling Demon Lord's Starter Shop");
		expect(new Entry(titles).title).toBe("Sudachi no Maoujou");
		expect(new Entry({ native: "すだちの魔王城" }).title).toBe("すだちの魔王城");
		expect(new Entry({}).title).toBeNull();
	});

	test("is a synonym named after the English title of a prequel", () => {
		expect(new Entry(blueBox).title).toBe("Blue Box Season 3");
	});

	test("gives way to an official English title", () => {
		expect(
			new Entry({
				...blueBox,
				english: "Blue Box: Season Three",
			}).title,
		).toBe("Blue Box: Season Three");
	});

	test("is a synonym TMDB has as the entry's English name", () => {
		expect(
			new Entry({
				romaji: "Da Yu Hai Tang 2",
				synonyms: ["Big Fish & Begonia 2"],
				tmdb: {
					kind: "movie",
					name: "Big Fish and Begonia 2",
					season: null,
				},
			}).title,
		).toBe("Big Fish & Begonia 2");
	});

	test("is a synonym named after the show TMDB has it in", () => {
		expect(
			new Entry({
				predecessors: 1,
				romaji: "Mahou Shoujo ni Akogarete 2nd Season",
				synonyms: ["Mahoako 2", "Gushing Over Magical Girls Season 2"],
				tmdb: {
					kind: "tv",
					name: "Gushing Over Magical Girls",
					season: 2,
				},
			}).title,
		).toBe("Gushing Over Magical Girls Season 2");
	});

	test("is never a synonym nothing confirms", () => {
		expect(
			new Entry({
				romaji: "Zeikin de Katta Hon",
				synonyms: ["Racaille de bibliothèque", "Books Bought With Tax"],
				tmdb: {
					kind: "tv",
					name: "Library Rascals",
					season: 1,
				},
			}).title,
		).toBe("Zeikin de Katta Hon");
	});

	test("is never a synonym in another language, even one named after the show", () => {
		expect(
			new Entry({
				...blueBox,
				synonyms: ["Blue Box Temporada 3", "Blue Box: Staffel 3", "Blue Box 第3期"],
			}).title,
		).toBe("Ao no Hako Season 3");
	});

	test("is never a synonym of another season", () => {
		expect(
			new Entry({
				...blueBox,
				synonyms: ["Blue Box Season 2", "Blue Box"],
			}).title,
		).toBe("Ao no Hako Season 3");
	});

	test("is never the name of a show that only starts alike", () => {
		expect(
			new Entry({
				...blueBox,
				synonyms: ["Blue Boxer 3"],
			}).title,
		).toBe("Ao no Hako Season 3");
	});

	test("numbers a season AniList's own titles do not only when its place agrees", () => {
		const sequel = {
			predecessors: 1,
			relatives: ["Death March to the Parallel World Rhapsody"],
			romaji: "Death March Kara Hajimaru Isekai Kyousoukyoku (Zoku-hen)",
		};

		expect(
			new Entry({
				...sequel,
				synonyms: ["Death March to the Parallel World Rhapsody Season 2"],
			}).title,
		).toBe("Death March to the Parallel World Rhapsody Season 2");
		expect(
			new Entry({
				...sequel,
				synonyms: ["Death March to the Parallel World Rhapsody Season 3"],
			}).title,
		).toBe(sequel.romaji);
	});

	test("is not the bare name of the show for a special or a later part of it", () => {
		const part = {
			romaji: "Ling Long Zhongjie Pian",
			synonyms: ["Ling Cage"],
		};

		const tmdb = {
			kind: "tv",
			name: "Ling Cage",
			season: 1,
		} as const;

		expect(
			new Entry({
				...part,
				tmdb,
			}).title,
		).toBe("Ling Cage");
		expect(
			new Entry({
				...part,
				predecessors: 1,
				tmdb,
			}).title,
		).toBe(part.romaji);
		expect(
			new Entry({
				...part,
				tmdb: {
					...tmdb,
					season: 0,
				},
			}).title,
		).toBe(part.romaji);
	});

	test("stays romaji when that already carries the English name", () => {
		expect(
			new Entry({
				predecessors: 1,
				relatives: ["MARRIAGETOXIN"],
				romaji: "MARRIAGETOXIN 2nd Season",
				synonyms: ["Marriage Toxin Season 2", "MARRIAGETOXIN Season 2"],
			}).title,
		).toBe("MARRIAGETOXIN 2nd Season");
		expect(
			new Entry({
				predecessors: 1,
				relatives: ["Kiddy Grade"],
				romaji: "Kiddy GiRL-AND",
				synonyms: ["Kiddy Grade 2"],
				tmdb: {
					kind: "tv",
					name: "Kiddy GiRL-AND",
					season: 1,
				},
			}).title,
		).toBe("Kiddy GiRL-AND");
	});
});
