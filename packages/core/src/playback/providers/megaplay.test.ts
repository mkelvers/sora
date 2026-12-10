import { describe, expect, test } from "bun:test";

import { Label } from "./label";

describe("Label.language", () => {
	test("tags plain labels by language", () => {
		expect(
			["Arabic", "English", "French", "German", "Italian", "Russian", "Spanish"].map(
				(label) => new Label(label).language,
			),
		).toEqual(["ar", "en", "fr", "de", "it", "ru", "es"]);
	});

	test("tags languages whose names do not start with their code, as AniKoto's dubs carry them", () => {
		expect(
			["Swedish", "Czech", "Greek", "Malay", "Croatian", "Estonian", "Filipino"].map(
				(label) => new Label(label).language,
			),
		).toEqual(["sv", "cs", "el", "ms", "hr", "et", "fil"]);
	});

	test("adds the region of MegaPlay's regional labels", () => {
		expect(new Label("Portuguese (- Portuguese(Brazil))").language).toBe("pt-BR");
		expect(new Label("Spanish (- Spanish(Latin America))").language).toBe("es-419");
		expect(new Label("Spanish (- Espanol(Espana))").language).toBe("es-ES");
		expect(new Label("Spanish (- Español(España))").language).toBe("es-ES");
		expect(new Label("French (- French(Canada))").language).toBe("fr-CA");
	});

	test("reads the current region where a retired code shares its name", () => {
		expect(new Label("French (- Français (France))").language).toBe("fr-FR");
		expect(new Label("German (German - [ToonsHub] (Germany))").language).toBe("de-DE");
		expect(new Label("Russian (Russian - [ToonsHub] (Russia))").language).toBe("ru-RU");
	});

	test("adds the region however a label spells it, as That Time I Got Reincarnated as a Slime season 4 episode 16 and other dubs do", () => {
		expect(new Label("Portuguese (Brazil)").language).toBe("pt-BR");
		expect(new Label("Spanish (Latin America)").language).toBe("es-419");
		expect(new Label("Spanish (Spain)").language).toBe("es-ES");
		expect(new Label("Portuguese (- Português (Brasil))").language).toBe("pt-BR");
		expect(new Label("Spanish (- Español (LA))").language).toBe("es-419");
		expect(new Label("Spanish (- Latin American)").language).toBe("es-419");
		expect(new Label("Spanish (Spanish - [ToonsHub] (Latin America))").language).toBe("es-419");
		expect(new Label("Arabic (- Saudi Arabia)").language).toBe("ar-SA");
		expect(new Label("French (- Canadian)").language).toBe("fr-CA");
	});

	test("reads European as the language's own country", () => {
		expect(new Label("Portuguese (- European)").language).toBe("pt-PT");
		expect(new Label("Spanish (Spanish - European)").language).toBe("es-ES");
	});

	test("adds the script of Chinese labels", () => {
		expect(new Label("Chinese (- Simplified)").language).toBe("zh-Hans");
		expect(new Label("Chinese (Chinese - Traditional)").language).toBe("zh-Hant");
	});

	test("reads the language before a note such as a track type, a group or a number", () => {
		expect(new Label("English (English Signs [CR])").language).toBe("en");
		expect(new Label("German (German - (Forced))").language).toBe("de");
		expect(new Label("English 2").language).toBe("en");
		expect(new Label("English ([MK] Signs)").language).toBe("en");
		expect(new Label("Italian (- Cartelli)").language).toBe("it");
		expect(new Label("German (- Deutsch)").language).toBe("de");
		expect(new Label("Russian (- Русский (Russian))").language).toBe("ru");
		expect(new Label("Norwegian (Norwegian Bokmål - Bokmal)").language).toBe("no");
		expect(new Label("Japanese (- SDH)").language).toBe("ja");
		expect(new Label("English (AI)").language).toBe("en");
		expect(new Label("English (CC)").language).toBe("en");
		expect(new Label("Spanish (CR ASS) Spanish – Español (CC))").language).toBe("es");
	});

	test("reads Crunchyroll's labels, as Overgeared episode 8 carries them", () => {
		expect(new Label("Portuguese (CR ASS) Portuguese – Português (BR))").language).toBe("pt-BR");
		expect(new Label("Spanish (CR ASS) Spanish – Castellano)").language).toBe("es-ES");
		expect(new Label("Spanish (CR SRT) Spanish – Español (LA) [SDH])").language).toBe("es-419");
		expect(new Label("Chinese (CR ASS) Chinese – 简体中文)").language).toBe("zh-Hans");
		expect(new Label("Chinese (CR ASS) Chinese – 繁體中文)").language).toBe("zh-Hant");
		expect(new Label("English (CR ASS) English [Forced])").language).toBe("en");
	});

	test("finds the language a label whose start was cut off names among its notes", () => {
		expect(new Label("CR ASS) Filipino – Filipino (PH) fil").language).toBe("fil-PH");
	});

	test("tags a label that names no language as undetermined rather than guessing", () => {
		expect(new Label("Klingon").language).toBe("und");
		expect(new Label("Track 3").language).toBe("und");
	});
});
