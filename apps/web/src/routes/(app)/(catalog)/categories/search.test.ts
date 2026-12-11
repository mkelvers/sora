import { expect, test } from "bun:test";

import { CategorySearch } from "./search";

test("matches abbreviated and case-insensitive category values", () => {
	expect(new CategorySearch("iskai").matches("Tags Isekai")).toBe(true);
	expect(new CategorySearch("MADHOUSE").matches("Studios Madhouse")).toBe(true);
	expect(new CategorySearch("sci fi").matches("Genres Sci-Fi")).toBe(true);
});

test("matches section names and requires every query word", () => {
	expect(new CategorySearch("studios").matches("Studios Bones")).toBe(true);
	expect(new CategorySearch("studios bones").matches("Studios Bones")).toBe(true);
	expect(new CategorySearch("studios bones").matches("Studios Madhouse")).toBe(false);
	expect(new CategorySearch("iskai").matches("Genres Romance")).toBe(false);
	expect(new CategorySearch("iskai").matches("Kyoto Animation", "Studios")).toBe(false);
	expect(new CategorySearch("studios bones").matches("Bones", "Studios")).toBe(true);
});

test("empty and whitespace queries retain all values", () => {
	expect(new CategorySearch("").matches("Genres Action")).toBe(true);
	expect(new CategorySearch("  \t ").matches("Tags Isekai")).toBe(true);
});

const catalog = {
	genres: ["Action", "Romance"],
	studios: ["Studio Ghibli", "ufotable", "Romance Pictures"],
	tags: [{ name: "Romantic Subtext" }, { name: "School" }, { name: "Love Triangle" }],
};

test("category suggestions put exact names before partial matches with their own filters", () => {
	expect(new CategorySearch("  ROMANCE  ").suggestions(catalog)).toEqual([
		{
			kind: "Genre",
			name: "Romance",
			preset: { genres: ["Romance"] },
		},
		{
			kind: "Studio",
			name: "Romance Pictures",
			preset: { studios: ["Romance Pictures"] },
		},
	]);
	expect(new CategorySearch("school").suggestions(catalog)).toEqual([
		{
			kind: "Tag",
			name: "School",
			preset: { tags: ["School"] },
		},
	]);
	expect(new CategorySearch("ufotable").suggestions(catalog)).toEqual([
		{
			kind: "Studio",
			name: "ufotable",
			preset: { studios: ["ufotable"] },
		},
	]);
});

test("studio queries accept a section prefix without dropping studio names", () => {
	expect(new CategorySearch(" Studios   ufotable ").studioQuery).toBe("ufotable");
	expect(new CategorySearch("Studio Ghibli").studioQuery).toBe("studio ghibli");
	expect(new CategorySearch("studios").studioQuery).toBe("");
	expect(new CategorySearch("a".repeat(101)).studioQuery).toBe("");
});

test("suggestions skip blank and one letter terms and separate duplicate category names", () => {
	expect(new CategorySearch(" ").suggestions(catalog)).toEqual([]);
	expect(new CategorySearch("a").suggestions(catalog)).toEqual([]);
	expect(
		new CategorySearch("action")
			.suggestions({
				...catalog,
				studios: ["Action"],
			})
			.map((match) => match.kind),
	).toEqual(["Genre", "Studio"]);
});

test("section prefixes narrow suggestions to the named group", () => {
	expect(
		new CategorySearch("studios ufotable").suggestions(catalog).map((item) => item.name),
	).toEqual(["ufotable"]);
	expect(
		new CategorySearch("genres romance").suggestions(catalog).map((item) => item.kind),
	).toEqual(["Genre"]);
	expect(new CategorySearch("tags romance").suggestions(catalog)).toEqual([]);
});

test("only complete group names match a whole section", () => {
	expect(new CategorySearch("g").matches("Action", "Genres")).toBe(false);
	expect(new CategorySearch("tag").matches("School", "Tags")).toBe(false);
	expect(new CategorySearch("stu").matches("Toei Animation", "Studios")).toBe(false);
	expect(new CategorySearch("tags").matches("School", "Tags")).toBe(true);
	expect(new CategorySearch("tags school").studioQuery).toBe("");
	expect(new CategorySearch("genres action").studioQuery).toBe("");
});
