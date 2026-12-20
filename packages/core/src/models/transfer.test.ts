import { describe, expect, test } from "bun:test";

import { LibraryImportSchema } from "./transfer";

describe("a file from another Sora", () => {
	const first = {
		exported_at: "2024-01-01T00:00:00.000Z",
		format: "sora-library",
		history: [],
		version: 1,
		watchlist: [],
	};

	const second = {
		...first,
		ratings: [],
		titles: [],
		version: 2,
	};

	const third = {
		exported_at: first.exported_at,
		format: first.format,
		lists: ["Isekai"],
		taste_by_genre: [],
		titles: [],
		version: 3,
	};

	test.each([first, second, third])("is accepted, version $version", (document) => {
		const request = {
			document,
			source: "sora",
		};

		expect(LibraryImportSchema.safeParse(request).success).toBe(true);
	});

	test.each([0, 6, 2.5])("is refused with a rating of %p", (rating) => {
		const request = {
			document: {
				...second,
				ratings: [
					{
						anilist_id: 1,
						rated_at: first.exported_at,
						rating,
					},
				],
			},
			source: "sora",
		};

		expect(LibraryImportSchema.safeParse(request).success).toBe(false);
	});

	test("is refused from a version this Sora does not know", () => {
		const request = {
			document: {
				...third,
				version: 4,
			},
			source: "sora",
		};

		expect(LibraryImportSchema.safeParse(request).success).toBe(false);
	});
});
