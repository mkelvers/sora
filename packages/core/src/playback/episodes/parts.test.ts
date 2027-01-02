import { describe, expect, test } from "bun:test";

import { divide } from "./parts";
import { list, following } from "./parts.fixture";

describe("divide", () => {
	test("ends Attack on Titan Season 3 where Part 2 begins in the same AniKoto series", () => {
		const part = following(list("1585", 10, { video: 13 }), { offset: 12 });
		const { moved, own } = divide(list("1585", 22), 12, [part]);

		expect(own).toEqual(list("1585", 12));
		expect(moved.map(({ from, to }) => [from, to])).toEqual(
			Array.from({ length: 10 }, (_, index) => [13 + index, index + 1]),
		);
		expect(moved.every((episode) => episode.part === part)).toBe(true);
	});

	test("gives each episode of a list that runs through two parts to the one it belongs to", () => {
		const second = following(list("2992", 1, { video: 2 }), {
			offset: 1,
			seriesId: "second",
		});

		const third = following(list("2992", 2, { video: 3 }), {
			isNext: false,
			offset: 2,
			seriesId: "third",
		});

		const { moved, own } = divide(list("2992", 4), 1, [second, third]);

		expect(own).toHaveLength(1);
		expect(moved.map(({ from, part, to }) => [from, part.seriesId, to])).toEqual([
			[2, "second", 1],
			[3, "third", 1],
			[4, "third", 2],
		]);
	});

	test("leaves an episode just out to an airing part that does not list it yet", () => {
		const part = following(list("1585", 3, { video: 13 }), {
			episodes: 10,
			offset: 12,
		});

		const { moved, own } = divide(list("1585", 16), 12, [part]);

		expect(own).toHaveLength(12);
		expect(moved.at(-1)).toMatchObject({
			from: 16,
			to: 4,
		});
	});

	test("leaves an episode just out to a part that is only known by the videos both list", () => {
		const part = following(list("god-of-war", 353, { video: 273 }), { episodes: 506 });
		const { moved, own } = divide(list("god-of-war", 626), 272, [part]);

		expect(own).toHaveLength(272);
		expect(moved.at(-1)).toMatchObject({
			from: 626,
			to: 354,
		});
	});

	test("ends a season at a part AniKoto also lists in a series of its own", () => {
		const { moved, own } = divide(list("1365", 24), 12, [following(list("1491", 12))]);

		expect(own).toHaveLength(12);
		expect(moved).toHaveLength(12);
	});

	test("keeps episodes whose dub only the season's list has", () => {
		const season = list("1340", 25, { languages: ["sub", "dub"] });
		const { moved, own } = divide(season, 13, [following(list("1563", 12))]);

		expect(own).toEqual(season);
		expect(moved).toEqual([]);
	});

	test("keeps episodes no later part has a page for", () => {
		const season = list("7020", 288);
		const part = following(list("7020", 52, { video: 27 }), { offset: 26 });

		expect(divide(season, 26, [part]).own).toEqual(season);
	});

	test("keeps a special after the finale, whatever the next part's count", () => {
		const season = list("1038", 2);

		expect(divide(season, 1, [following(list("1039", 1))]).own).toEqual(season);
	});

	test("keeps a longer list beside a next part of another length", () => {
		const season = list("1300", 14);

		expect(divide(season, 12, [following(list("1442", 12))]).own).toEqual(season);
		expect(divide(season, 12, []).own).toEqual(season);
	});

	test("keeps the list of a season whose next part was matched to its first episode", () => {
		const season = list("831", 161);
		const part = following(list("831", 161), { episodes: 143 });

		expect(divide(season, 18, [part]).own).toEqual(season);
	});
});
