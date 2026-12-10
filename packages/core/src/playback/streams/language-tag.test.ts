import { describe, expect, test } from "bun:test";

import { LanguageTag } from "./language-tag";

describe("LanguageTag", () => {
	test("leaves out only the region a language implies", () => {
		expect(
			["pt-BR", "es-ES", "de-DE", "zh-Hant-TW", "es-419", "pt-PT", "ar-SA", "en", "und"].map(
				(tag) => new LanguageTag(tag).simplest,
			),
		).toEqual(["pt", "es", "de", "zh-Hant", "es-419", "pt-PT", "ar-SA", "en", "und"]);
	});

	test("names tags recorded with and without an implied region alike", () => {
		expect(new LanguageTag("pt-BR").name).toBe("Portuguese");
		expect(new LanguageTag("pt").name).toBe("Portuguese");
		expect(new LanguageTag("es-419").name).toBe("Latin American Spanish");
	});

	test("names a region in a menu only to tell tracks of one language apart, or when the language does not imply it", () => {
		expect(new LanguageTag("de-DE").nameAmong(["en", "de-DE"])).toBe("German");
		expect(new LanguageTag("es-ES").nameAmong(["es", "es-ES"])).toBe("Spanish (Spain)");
		expect(new LanguageTag("es").nameAmong(["es", "es-ES"])).toBe("Spanish");
		expect(new LanguageTag("es-ES").nameAmong(["es-419", "es-ES"])).toBe("Spanish (Spain)");
		expect(new LanguageTag("ar-SA").nameAmong(["ar-SA"])).toBe("Arabic (Saudi Arabia)");
	});

	test("names no language for an undetermined or malformed tag", () => {
		expect(new LanguageTag("und").nameAmong(["und"])).toBeNull();
		expect(new LanguageTag("not a tag").name).toBeNull();
	});

	test("counts a tag without a region as every region of its language, but two regions as different", () => {
		expect(new LanguageTag("es").is("es-419")).toBe(true);
		expect(new LanguageTag("ar").is("ar-SA")).toBe(true);
		expect(new LanguageTag("es-419").is("es-ES")).toBe(false);
		expect(new LanguageTag("zh-Hans").is("zh-Hant")).toBe(false);
		expect(new LanguageTag("en").is("de")).toBe(false);
		expect(new LanguageTag("und").is("und")).toBe(false);
	});
});
