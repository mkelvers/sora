import { describe, expect, test } from "bun:test";

import { defined } from "@sora/shared";

import { Message, startsWhen } from "./message";
import { announcements, groupReleases } from "./notifications";
import type { ReleasedEpisode } from "./notifications";

const monday = new Date("2026-09-28T15:00:00Z");
const tuesday = new Date("2026-09-29T15:00:00Z");

/** Episodes `from` to `to` of a series, released at `releasedAt`. */
class Released {
	readonly episodes: ReleasedEpisode[];

	constructor(
		seriesId: string,
		from: number,
		to: number,
		releasedAt: Date,
		overrides: Partial<ReleasedEpisode> = {},
	) {
		this.episodes = Array.from(
			{
				length: to - from + 1,
			},
			(_, index) => ({
				dubbed: false,
				number: from + index,
				releasedAt,
				seriesId,
				stillUrl: `still-${from + index}`,
				title: `Episode ${from + index}`,
				watched: false,
				...overrides,
			}),
		);
	}
}

describe("groupReleases", () => {
	test("makes one notification of the episodes of a series that came out together", () => {
		const [notification, ...rest] = groupReleases(new Released("slime", 4, 6, monday).episodes);

		expect(rest).toEqual([]);
		expect(notification).toMatchObject({
			episode_title: "Episode 6",
			first_episode: 4,
			id: "slime:4",
			kind: "episodes",
			last_episode: 6,
			released_at: monday.toISOString(),
			still_url: "still-6",
			unread: true,
		});
	});

	test("makes a notification of each moment and orders them newest first", () => {
		const groups = groupReleases([
			...new Released("slime", 4, 4, monday).episodes,
			...new Released("slime", 5, 5, tuesday).episodes,
			...new Released("frieren", 9, 9, monday).episodes,
		]);

		expect(groups.map((group) => group.id)).toEqual(["slime:5", "slime:4", "frieren:9"]);
	});

	test("calls a group that starts with the first episode a premiere", () => {
		const [notification] = groupReleases(new Released("slime", 1, 2, monday).episodes);

		expect(notification).toMatchObject({
			kind: "premiere",
			still_url: "still-1",
		});
	});

	test("leaves out a group the profile played an episode of", () => {
		const groups = groupReleases([
			...new Released("slime", 4, 5, monday, {
				watched: false,
			}).episodes,
			...new Released("slime", 6, 6, monday, {
				watched: true,
			}).episodes,
			...new Released("slime", 7, 7, tuesday).episodes,
		]);

		expect(groups.map((group) => group.id)).toEqual(["slime:7"]);
	});

	test("keeps later episodes and dubs of a connected season", () => {
		const groups = groupReleases([
			...new Released("season-2", 1, 1, monday).episodes,
			...new Released("season-2", 2, 2, tuesday).episodes,
			...new Released("season-2", 1, 2, tuesday, {
				dubbed: true,
			}).episodes,
		]);

		expect(groups.map((group) => group.id)).toEqual(["season-2:2", "season-2:1:dub", "season-2:1"]);
	});

	test("keeps a dub when its episodes are played", () => {
		const [notification, ...rest] = groupReleases(
			new Released("slime", 3, 4, monday, {
				dubbed: true,
				watched: true,
			}).episodes,
		);

		expect(rest).toEqual([]);
		expect(notification).toMatchObject({
			id: "slime:3:dub",
			kind: "dub",
			last_episode: 4,
		});
	});

	test("keeps the same ID when an episode's time is corrected", () => {
		const before = groupReleases(new Released("slime", 4, 4, monday).episodes);
		const after = groupReleases(new Released("slime", 4, 4, tuesday).episodes);

		expect(defined(after[0]).id).toBe(defined(before[0]).id);
	});

	test("leaves out deleted notifications and marks read ones", () => {
		const episodes = [
			...new Released("slime", 4, 4, monday).episodes,
			...new Released("frieren", 9, 9, monday).episodes,
		];

		const groups = groupReleases(episodes, new Set(["slime:4"]), new Set(["frieren:9"]));

		expect(groups.map((group) => [group.id, group.unread])).toEqual([["frieren:9", false]]);
	});
});

describe("announcements", () => {
	test("makes one notification per announced season, keyed apart from its premiere", () => {
		const groups = announcements(
			[
				{
					seriesId: "season-4",
					storedAt: monday,
				},
				{
					seriesId: "film",
					storedAt: tuesday,
				},
			],
			new Set(),
			new Set(["film:announced"]),
		);

		expect(groups).toEqual([
			{
				episode_title: null,
				first_episode: null,
				id: "season-4:announced",
				kind: "announced",
				last_episode: null,
				released_at: monday.toISOString(),
				seriesId: "season-4",
				still_url: null,
				unread: true,
			},
			expect.objectContaining({
				id: "film:announced",
				unread: false,
			}),
		]);
	});

	test("leaves out deleted announcements", () => {
		const groups = announcements(
			[
				{
					seriesId: "season-4",
					storedAt: monday,
				},
			],
			new Set(["season-4:announced"]),
		);

		expect(groups).toEqual([]);
	});
});

describe("startsWhen", () => {
	test("words a start date as precisely as AniList knows it", () => {
		expect(startsWhen("2027")).toBe("in 2027");
		expect(startsWhen("2027-04")).toBe("in April 2027");
		expect(startsWhen("2027-04-04")).toBe("on April 4, 2027");
	});

	test("has nothing to say without a start date", () => {
		expect(startsWhen(null)).toBeNull();
		expect(startsWhen("")).toBeNull();
	});
});

describe("Message", () => {
	const season = {
		movie: false,
		startDate: null,
	};

	const film = {
		movie: true,
		startDate: null,
	};

	const episodeFive = {
		episode_title: "The Hero",
		first_episode: 5,
		last_episode: 5,
	};

	const announced = {
		episode_title: null,
		first_episode: null,
		kind: "announced",
		last_episode: null,
	} as const;

	test("names a single episode, and its title when it may be shown", () => {
		expect(
			new Message(
				{
					...episodeFive,
					kind: "episodes",
				},
				season,
			).text,
		).toBe(
			'Episode 5, "The Hero", is now available to watch. You can find it in the episode list on the season\'s page.',
		);
		expect(
			new Message(
				{
					...episodeFive,
					episode_title: null,
					kind: "episodes",
				},
				season,
			).text,
		).toBe(
			"Episode 5 is now available to watch. You can find it in the episode list on the season's page.",
		);
	});

	test.each([
		[
			"Episode 5",
			"Episode 5 is now available to watch. You can find it in the episode list on the season's page.",
		],
		[
			"Episode 720",
			"Episode 5 is now available to watch. You can find it in the episode list on the season's page.",
		],
		[
			"Episode 720: The Hero",
			'Episode 5, "Episode 720: The Hero", is now available to watch. You can find it in the episode list on the season\'s page.',
		],
	])("shows the title %p only when it is a real one", (title, message) => {
		expect(
			new Message(
				{
					...episodeFive,
					episode_title: title,
					kind: "episodes",
				},
				season,
			).text,
		).toBe(message);
	});

	test("names the first and last of several episodes", () => {
		expect(
			new Message(
				{
					...episodeFive,
					first_episode: 4,
					kind: "episodes",
				},
				season,
			).text,
		).toBe(
			"2 new episodes are now available to watch, episodes 4 through 5. You can find them in the episode list on the season's page.",
		);
		expect(
			new Message(
				{
					...episodeFive,
					first_episode: 2,
					kind: "episodes",
				},
				season,
			).text,
		).toBe(
			"4 new episodes are now available to watch, episodes 2 through 5. You can find them in the episode list on the season's page.",
		);
	});

	test("says a season started with the episodes that are out", () => {
		expect(
			new Message(
				{
					episode_title: "Departure",
					first_episode: 1,
					kind: "premiere",
					last_episode: 1,
				},
				season,
			).text,
		).toBe(
			'The season has started. Episode 1, "Departure", is now available to watch, and you can open the season\'s page to see its episode list.',
		);
		expect(
			new Message(
				{
					episode_title: null,
					first_episode: 1,
					kind: "premiere",
					last_episode: 12,
				},
				season,
			).text,
		).toBe(
			"The season has started with 12 episodes available to watch. Episodes 1 through 12 are listed on the season's page.",
		);
	});

	test("says which episodes were dubbed", () => {
		expect(
			new Message(
				{
					...episodeFive,
					kind: "dub",
				},
				season,
			).text,
		).toBe(
			'The English dub of episode 5, "The Hero", is now available. You can switch to English audio in the player for this episode.',
		);
		expect(
			new Message(
				{
					...episodeFive,
					first_episode: 1,
					kind: "dub",
				},
				season,
			).text,
		).toBe(
			"English dubs are now available for episodes 1 through 5. You can choose English audio in the player for all 5 episodes.",
		);
	});

	test("never numbers a film's episode", () => {
		const release = {
			episode_title: "The Movie",
			first_episode: 1,
			last_episode: 1,
		};

		expect(
			new Message(
				{
					...release,
					kind: "premiere",
				},
				film,
			).text,
		).toBe(
			"The film is now available to watch in Sora. Open its page to see the available audio versions and start watching.",
		);
		expect(
			new Message(
				{
					...release,
					kind: "dub",
				},
				film,
			).text,
		).toBe(
			"The English dub is now available. You can choose the dubbed version when you start the film.",
		);
	});

	test("says when an announced title comes, if that is known", () => {
		expect(
			new Message(announced, {
				...season,
				startDate: "2027-04",
			}).text,
		).toBe("A new season has been announced. It is set to start in April 2027.");
		expect(new Message(announced, season).text).toBe(
			"A new season has been announced. No start date has been set yet.",
		);
		expect(
			new Message(announced, {
				...film,
				startDate: "2027-04-04",
			}).text,
		).toBe("A new film has been announced. It is set to start on April 4, 2027.");
		expect(new Message(announced, film).text).toBe(
			"A new film has been announced. No start date has been set yet.",
		);
	});
});
