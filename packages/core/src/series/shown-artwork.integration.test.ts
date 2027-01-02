import { beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

import { defined } from "@sora/shared";
import { eq, inArray } from "drizzle-orm";

import type { MediaRelation } from "../anilist/graphql.generated";
import { anime } from "../catalog/models/anime.fixture";
import { catalog } from "../catalog/queries/anime";
import { db } from "../database/client";
import { animeSearch } from "../database/schema/catalog";
import {
	imageEdge,
	noArtwork,
	series,
	titleArtwork,
	titleEpisode,
	titleRelation,
} from "../database/schema/series";
import { Cards } from "../library/featured/cards";
import { titles, toCards } from "./queries";

const showKey = "tv:-81";
const showBackdrop = "https://image.tmdb.org/t/p/original/show.jpg";
const showLogo = "https://image.tmdb.org/t/p/w500/show.png";
const filmBackdrop = "https://image.tmdb.org/t/p/original/film.jpg";
const banner = "https://s4.anilist.co/file/anilistcdn/media/anime/banner/remake.jpg";

/** Stored titles with negative AniList IDs, so they never meet the development database's own. */
const entries: {
	anilistId: number;
	backdropUrl?: string;
	key: string;
	kind: "tv" | "movie" | "standalone";
	logoUrl?: string;
	title: string;
}[] = [
	{
		anilistId: -8101,
		backdropUrl: showBackdrop,
		key: showKey,
		kind: "tv",
		logoUrl: showLogo,
		title: "Blue Crate",
	},
	// A season TMDB does not list yet, which follows the show through a film,
	// and the one after it.
	{
		anilistId: -8102,
		backdropUrl: filmBackdrop,
		key: "movie:-82",
		kind: "movie",
		title: "Blue Crate: The Film",
	},
	{
		anilistId: -8103,
		key: "anilist:-8103",
		kind: "standalone",
		title: "Blue Crate Season 2",
	},
	{
		anilistId: -8104,
		key: "anilist:-8104",
		kind: "standalone",
		title: "Blue Crate Season 3",
	},
	// Titles that share the show's name or its relations, but are not the show.
	{
		anilistId: -8105,
		backdropUrl: banner,
		key: "anilist:-8105",
		kind: "standalone",
		title: "Blue Crate: Remake",
	},
	{
		anilistId: -8106,
		key: "anilist:-8106",
		kind: "standalone",
		title: "Blue Crate: Spin-Off",
	},
	{
		anilistId: -8107,
		key: "anilist:-8107",
		kind: "standalone",
		title: "Red Barrel",
	},
	{
		anilistId: -8108,
		key: "anilist:-8108",
		kind: "standalone",
		title: "Blue Crate: Origins",
	},
	// A film's sequel, which no show is behind, and two prequels of each other.
	{
		anilistId: -8109,
		backdropUrl: filmBackdrop,
		key: "movie:-83",
		kind: "movie",
		title: "Green Box",
	},
	{
		anilistId: -8110,
		key: "anilist:-8110",
		kind: "standalone",
		title: "Green Box 2",
	},
	{
		anilistId: -8111,
		key: "anilist:-8111",
		kind: "standalone",
		title: "Loop",
	},
	{
		anilistId: -8112,
		key: "anilist:-8112",
		kind: "standalone",
		title: "Loop 2",
	},
];

class Stored {
	readonly anilistId: number;

	constructor(anilistId: number) {
		this.anilistId = anilistId;
	}

	get id() {
		return `artwork${this.anilistId}`;
	}

	async card() {
		const rows = await db.select().from(series).where(eq(series.id, this.id));
		const cards = await toCards(rows);

		return defined(cards.get(this.id));
	}
}

describe("artwork of a title TMDB does not list", () => {
	beforeAll(async () => {
		const now = new Date();

		await db.insert(series).values(
			entries.map((entry) => ({
				...entry,
				id: new Stored(entry.anilistId).id,
				laidOutAt: now,
				posterUrl: `https://s4.anilist.co/${entry.anilistId}.jpg`,
			})),
		);

		await db.insert(animeSearch).values(
			entries.map(({ anilistId, title }) => ({
				anilistId,
				genres: [],
				isAdult: false,
				popularity: 0,
				romaji: title,
				searchText: title,
				synonyms: [],
				trending: 0,
				updatedAt: now,
			})),
		);

		// How each title lists another: `[from, relation, to]`.
		await db.insert(titleRelation).values(
			(
				[
					[-8102, "PREQUEL", -8101],
					[-8103, "PREQUEL", -8102],
					[-8104, "PREQUEL", -8103],
					[-8105, "ALTERNATIVE", -8101],
					[-8106, "PARENT", -8101],
					[-8107, "PREQUEL", -8101],
					[-8108, "SEQUEL", -8101],
					[-8110, "PREQUEL", -8109],
					[-8111, "PREQUEL", -8112],
					[-8112, "PREQUEL", -8111],
				] satisfies [number, MediaRelation, number][]
			).map(([from, relation, to], position) => ({
				anilistId: to,
				position,
				relation,
				seriesId: new Stored(from).id,
			})),
		);
	});

	test.each([-8103, -8104])(
		"is that of the show %d continues, with its own poster",
		async (anilistId) => {
			expect(await new Stored(anilistId).card()).toMatchObject({
				backdrop_url: showBackdrop,
				kind: "standalone",
				logo_url: showLogo,
				poster_url: `https://s4.anilist.co/${anilistId}.jpg`,
			});
		},
	);

	test.each([
		["a remake", -8105, banner],
		["a spin-off", -8106, null],
		["a sequel of another name", -8107, null],
		["a prequel", -8108, null],
		["a film's sequel", -8110, null],
		["titles that are each other's prequel", -8111, null],
	])("is never borrowed by %s", async (_, anilistId, backdropUrl) => {
		expect(await new Stored(anilistId).card()).toMatchObject({
			backdrop_url: backdropUrl,
			logo_url: null,
		});
	});

	test("follows the artwork chosen for the show, and where its logo is placed", async () => {
		const chosen = "https://image.tmdb.org/t/p/original/chosen.jpg";

		await db.insert(titleArtwork).values({
			backdropUrlOverride: chosen,
			key: showKey,
			logoOffsetX: 0.1,
			logoScale: 1.5,
			logoUrlOverride: noArtwork,
		});

		expect(await new Stored(-8103).card()).toMatchObject({
			backdrop_url: chosen,
			logo_offset_x: 0.1,
			logo_scale: 1.5,
			logo_url: null,
		});
	});

	test("gives way to what was chosen for the title itself", async () => {
		const logo = "https://image.tmdb.org/t/p/w500/own.png";

		await db.insert(titleArtwork).values([
			{
				backdropUrlOverride: "https://image.tmdb.org/t/p/original/chosen.jpg",
				key: showKey,
				logoScale: 1.5,
			},
			{
				backdropUrlOverride: noArtwork,
				key: "anilist:-8103",
				logoUrlOverride: logo,
			},
		]);

		expect(await new Stored(-8103).card()).toMatchObject({
			backdrop_url: null,
			logo_scale: 1,
			logo_url: logo,
		});
	});

	test("is its own once TMDB lists it", async () => {
		await db
			.update(series)
			.set({
				backdropUrl: filmBackdrop,
				key: "tv:-84",
				kind: "tv",
			})
			.where(eq(series.anilistId, -8103));

		expect(await new Stored(-8103).card()).toMatchObject({
			backdrop_url: filmBackdrop,
			logo_url: null,
		});
	});

	test("fills the sides of the series page with the borrowed backdrop's colours", async () => {
		const edges = {
			left: "#102030",
			right: "#405060",
		};

		await db.insert(imageEdge).values({
			...edges,
			url: showBackdrop,
		});

		spyOn(catalog, "anime").mockResolvedValue(anime(-8103));

		try {
			expect(await titles.get(new Stored(-8103).id)).toMatchObject({
				backdrop_edges: edges,
				backdrop_url: showBackdrop,
				logo_url: showLogo,
			});
		} finally {
			mock.restore();
		}
	});

	test("stands in for the stills its episodes have none of", async () => {
		await db.insert(titleEpisode).values({
			airedAt: new Date("2026-01-01T00:00:00Z"),
			number: 1,
			seriesId: new Stored(-8103).id,
		});

		expect(await titles.episodes(new Stored(-8103).id)).toMatchObject([
			{
				number: 1,
				still_url: showBackdrop,
			},
		]);
	});

	test("never leads the home page", async () => {
		const ids = [new Stored(-8101).id, new Stored(-8103).id];

		const rows = await db.select().from(series).where(inArray(series.id, ids));

		const [cards, featured] = await Promise.all([toCards(rows), Cards.load(ids)]);

		expect([...cards.keys()].toSorted()).toEqual(ids.toSorted());
		expect(featured.get(new Stored(-8101).id)).toBeDefined();
		expect(featured.get(new Stored(-8103).id)).toBeUndefined();
	});
});
