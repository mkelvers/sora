import type { AnimeFormat } from "../catalog/models/anime";
import type { FranchisePart } from "../models/series";
import { Name } from "./name";

/** What {@link Franchise} needs to know about each title. */
export interface FranchiseTitle {
	seriesId: string;
	anilistId: number;
	/** What the picker shows. */
	title: string;
	/** AniList's own, which decides the titles that belong together whatever they are shown by. */
	officialTitle: string;
	format: AnimeFormat | null;
	/** `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`; `null` when unknown. */
	startDate: string | null;
	episodeCount: number;
}

/** Relationships used to keep adaptations and recaps out of the viewing path. */
export interface FranchiseOptions {
	/** Pairs of titles that adapt the same story. */
	alternatives?: readonly (readonly [number, number])[];
	/** AniList IDs explicitly identified as summaries or compilations. */
	summaries?: readonly number[];
	/** Keep an explicitly selected extra available in the picker. */
	currentId?: number;
	/** Titles that share the universe without being part of the story; they never start it. */
	crossovers?: readonly number[];
	/** Titles of another story, reached only across a spin-off; they never start this one. */
	apart?: readonly number[];
	/**
	 * Pairs of an original and a title AniList lists as its spin-off. The
	 * spin-off and its sequels are a story of their own and never join the
	 * original's seasons.
	 */
	spinOffs?: readonly (readonly [number, number])[];
	/**
	 * Pairs of a title and one AniList lists as its side story. A chain of side
	 * stories named after the show, such as Overlord's Ple Ple Pleiades, never
	 * joins its seasons across a gap (see `Franchise.#joinAcrossGaps`).
	 */
	sideStories?: readonly (readonly [number, number])[];
	/**
	 * Titles with nothing to watch, such as a film AniKoto does not carry yet.
	 * They still link the titles around them into one story but are never
	 * listed, and `next_series_id` skips over them.
	 */
	unlisted?: readonly number[];
}

type SequelLink = readonly [number, number];

export const isNamedAfter = (title: string, original: string) =>
	new Name(new Name(title).plain).without(new Name(original).plain) !== null;

export class Franchise {
	/** Formats that can establish the default TV/web adaptation. */
	static readonly #seasonFormats = new Set<AnimeFormat>(["TV", "TV_SHORT", "ONA"]);

	/** Formats of a short sequel that is watched as part of the season before it. */
	static readonly #specialFormats = new Set<AnimeFormat>(["SPECIAL", "OVA"]);

	readonly #sequels: readonly SequelLink[];
	readonly #options: FranchiseOptions;
	readonly #byRelease: FranchiseTitle[];
	readonly #links: SequelLink[];
	readonly #selected: FranchiseTitle | undefined;

	constructor(
		titles: readonly FranchiseTitle[],
		sequels: readonly SequelLink[],
		options: FranchiseOptions = {},
	) {
		this.#sequels = sequels;
		this.#options = options;

		this.#byRelease = [
			...new Map(titles.map((title) => [title.anilistId, title])).values(),
		].toSorted((left, right) =>
			(left.startDate ?? "9999").localeCompare(right.startDate ?? "9999"),
		);

		const stories = this.#spinOffStories;

		// A spin-off's own page lists the spin-off's seasons, not its original's.
		const ownStory = stories.find(
			(story) => options.currentId !== undefined && story.has(options.currentId),
		);

		this.#selected = this.#startOf(
			this.#byRelease.filter((title) => {
				if (options.unlisted?.includes(title.anilistId)) {
					return false;
				}

				if (ownStory) {
					return ownStory.has(title.anilistId);
				}

				return !options.apart?.includes(title.anilistId);
			}),
		);

		this.#links = [...sequels];
		const selected = this.#selected;

		if (sequels.length > 0 && selected) {
			this.#joinAcrossGaps(
				selected,
				new Set([
					...(options.alternatives ?? []).flat(),
					...(options.summaries ?? []),
					...stories
						.filter((story) => !story.has(selected.anilistId))
						.flatMap((story) => [...story]),
				]),
			);
		}
	}

	static #isSeason(title: FranchiseTitle) {
		return title.format !== null && Franchise.#seasonFormats.has(title.format);
	}

	static #component(links: readonly SequelLink[], id: number) {
		const ids = new Set([id]);

		for (let frontier = [id]; frontier.length > 0;) {
			const next = new Set<number>();

			for (const [left, right] of links) {
				if (frontier.includes(left) && !ids.has(right)) {
					next.add(right);
				}

				if (frontier.includes(right) && !ids.has(left)) {
					next.add(left);
				}
			}

			frontier = [...next];

			for (const member of frontier) {
				ids.add(member);
			}
		}

		return ids;
	}

	static #shortTitle(title: FranchiseTitle, base: string, seasons: readonly FranchiseTitle[]) {
		const full = title.title.replace(Name.qualifier, "");

		// Keep the title's own numbering, including untranslated sequel names.
		let numbered: RegExpMatchArray | null = null;

		if (seasons.includes(title)) {
			numbered = full.match(
				/\b(?:Season\s+(?<season>\d+)|(?<ordinal>\d+)(?:st|nd|rd|th)\s+Season)(?:\s+Part\s+(?<part>\d+))?$/iu,
			);
		}

		if (numbered) {
			let part = "";

			if (numbered[3]) {
				part = ` Part ${numbered[3]}`;
			}

			return `Season ${numbered[1] ?? numbered[2]}${part}`;
		}

		const rest = new Name(full).without(base);

		if (rest === null) {
			return title.title;
		}

		const named = rest
			.replace(/^the movie\b[\s:.-]*/iu, "")
			.replace(/[\s~-]+$/u, "")
			// A name wrapped in brackets loses its opening one with the prefix.
			.replace(/^(?<name>[^(]*)\)$/u, "$<name>");

		// A year, or a crossover such as I, Tsushima x Nameless Mouse, is no name on its own.
		if (/^\d{4}\)?$/u.test(named) || /^[x×]\s/iu.test(named)) {
			return title.title;
		}

		// The number of Macross 7 or City Hunter '91 is a name, not its place among the seasons.
		const shows = seasons.filter((season) => Franchise.#isSeason(season));

		if (/^[1-9]\d*$/u.test(named) && shows[Number(named) - 1] === title) {
			return `Season ${named}`;
		}

		if (named) {
			return named;
		}

		if (title.format && Franchise.#seasonFormats.has(title.format)) {
			return "Season 1";
		}

		return title.title;
	}

	get parts(): Omit<FranchisePart, "card">[] {
		const options = this.#options;
		const byRelease = this.#byRelease;
		const links = this.#links;
		const selected = this.#selected;
		const current = byRelease.find((title) => title.anilistId === options.currentId);
		const base = new Name(selected?.officialTitle ?? "").plain;
		let continuity = new Set<number>();

		if (selected) {
			continuity = Franchise.#component(links, selected.anilistId);
		}

		const omitted = this.#omitted(continuity);

		// Only forward continuations pull non-TV entries into the season picker.
		const forward = this.#forward;
		// A title released after the show it is a prequel of tells a story the show
		// grew out of; it is an extra, never a season ahead of the show.
		const lateOrigins = this.#origins;
		const selectedStart = selected?.startDate ?? "9999";

		const candidates = byRelease.filter((title) => {
			const isLateOrigin =
				lateOrigins.has(title.anilistId) && (title.startDate ?? "9999") > selectedStart;

			if (omitted.has(title.anilistId) || isLateOrigin) {
				return false;
			}

			if (links.length === 0) {
				return Franchise.#isSeason(title) && new Name(title.officialTitle).without(base) !== null;
			}

			const continues =
				Franchise.#isSeason(title) ||
				(selected && !Franchise.#isSeason(selected)) ||
				forward.has(title.anilistId);

			return continuity.has(title.anilistId) && continues;
		});

		const { cyclic, seasons } = this.#inWatchOrder(candidates);

		const others = byRelease.filter(
			(title) => !seasons.includes(title) && !omitted.has(title.anilistId),
		);

		const unlisted = new Set(options.unlisted);

		const followers = (id: number, seen: Set<number>): number[] =>
			this.#sequels
				.filter(([from, to]) => from === id && !omitted.has(to))
				.flatMap(([, to]) => {
					if (!unlisted.has(to)) {
						return [to];
					}

					if (seen.has(to)) {
						return [];
					}

					seen.add(to);

					return followers(to, seen);
				});

		const listed = seasons.filter((title) => !unlisted.has(title.anilistId));
		const seasonOfSpecial = this.#specials(listed);
		const storyName = new Name(selected?.title ?? "").story;
		const shown = [...seasons, ...others, ...this.#otherVersions(continuity)];

		if (current && omitted.has(current.anilistId)) {
			shown.push(current);
		}

		return shown
			.values()
			.filter((title) => !unlisted.has(title.anilistId))
			.map((title) => {
				const following = new Set(followers(title.anilistId, new Set()));
				const successors = listed.filter((part) => following.has(part.anilistId));
				let successor: FranchiseTitle | undefined;

				if (successors.length === 1) {
					[successor] = successors;
				}

				let next: string | null = null;

				const leads =
					successor &&
					seasons.indexOf(successor) > seasons.indexOf(title) &&
					successor.episodeCount > 0;

				if (successor && leads) {
					next = successor.seriesId;
				}

				const season = seasonOfSpecial.get(title.anilistId);
				let role: "alternative" | "extra" | "season" | "special" = "extra";

				if (season) {
					role = "special";
				} else if (seasons.includes(title)) {
					role = "season";
				} else if (omitted.has(title.anilistId)) {
					role = "alternative";
				}

				const continues =
					!cyclic && seasons.includes(title) && following.size === successors.length;

				let nextId: string | null = null;

				if (continues) {
					nextId = next;
				}

				return {
					episode_count: title.episodeCount,
					format: title.format,
					next_series_id: nextId,
					role,
					season_id: season?.seriesId ?? null,
					series_id: title.seriesId,
					title: Franchise.#shortTitle(title, storyName, seasons),
				};
			})
			.toArray();
	}

	get #spinOffStories() {
		return (this.#options.spinOffs ?? []).flatMap(([original, spinOff]) => {
			const story = Franchise.#component(this.#sequels, spinOff);

			if (story.has(original)) {
				return [];
			}

			return [story];
		});
	}

	#startOf(byRelease: readonly FranchiseTitle[]) {
		const { crossovers } = this.#options;
		const own = byRelease.filter((title) => !crossovers?.includes(title.anilistId));
		let starters = byRelease;

		if (own.length > 0) {
			starters = own;
		}

		const opening = starters.find((title) => Franchise.#isSeason(title)) ?? starters[0];

		if (!opening) {
			return opening;
		}

		// Such as Yu-Gi-Oh! for Yu-Gi-Oh! Zexal.
		const namedAfter = byRelease.find(
			(title) =>
				title !== opening &&
				(Franchise.#isSeason(title) || !Franchise.#isSeason(opening)) &&
				crossovers?.includes(title.anilistId) &&
				isNamedAfter(opening.officialTitle, title.officialTitle),
		);

		return namedAfter ?? opening;
	}

	#joinAcrossGaps(selected: FranchiseTitle, apart: ReadonlySet<number>) {
		const byRelease = this.#byRelease;
		const links = this.#links;
		const sideStories = this.#options.sideStories ?? [];
		const base = new Name(selected.officialTitle).plain;
		const joined = Franchise.#component(links, selected.anilistId);

		const sideChain = (title: FranchiseTitle) =>
			Franchise.#component(links, title.anilistId)
				.values()
				.some((id) => sideStories.some(([parent, child]) => child === id && joined.has(parent)));

		// AniList often leaves a gap between eras of one show.
		for (const title of byRelease) {
			const separate =
				joined.has(title.anilistId) ||
				apart.has(title.anilistId) ||
				!links.some(([left, right]) => left === title.anilistId || right === title.anilistId) ||
				!Franchise.#isSeason(title) ||
				new Name(new Name(title.officialTitle).plain).without(base) === null ||
				sideChain(title);

			if (separate) {
				continue;
			}

			const before = byRelease.findLast(
				(earlier) =>
					joined.has(earlier.anilistId) &&
					Franchise.#isSeason(earlier) &&
					(earlier.startDate ?? "9999") < (title.startDate ?? "9999"),
			);

			if (before) {
				links.push([before.anilistId, title.anilistId]);

				for (const id of Franchise.#component(links, title.anilistId)) {
					joined.add(id);
				}
			}
		}
	}

	#omitted(continuity: ReadonlySet<number>) {
		const options = this.#options;
		const omitted = new Set(options.summaries);

		for (const [left, right] of options.alternatives ?? []) {
			const leftTitle = this.#byRelease.find((title) => title.anilistId === left);
			const rightTitle = this.#byRelease.find((title) => title.anilistId === right);

			const differing =
				leftTitle &&
				rightTitle &&
				Franchise.#isSeason(leftTitle) !== Franchise.#isSeason(rightTitle);

			if (continuity.has(left) && !continuity.has(right)) {
				for (const id of Franchise.#component(this.#links, right)) {
					omitted.add(id);
				}
			} else if (continuity.has(right) && !continuity.has(left)) {
				for (const id of Franchise.#component(this.#links, left)) {
					omitted.add(id);
				}
			} else if (continuity.has(left) && differing) {
				let other = left;

				if (Franchise.#isSeason(leftTitle)) {
					other = right;
				}

				omitted.add(other);
			}
		}

		return omitted;
	}

	#otherVersions(continuity: ReadonlySet<number>) {
		const options = this.#options;
		const apart = new Set(options.apart);
		const unlisted = new Set(options.unlisted);
		const openings = new Set<FranchiseTitle>();

		for (const pair of options.alternatives ?? []) {
			const other = pair.find((id) => !continuity.has(id));

			const isVersion =
				other !== undefined && apart.has(other) && pair.some((id) => continuity.has(id));

			if (!isVersion) {
				continue;
			}

			const story = Franchise.#component(this.#links, other);

			const titles = this.#byRelease.filter(
				(title) => story.has(title.anilistId) && !unlisted.has(title.anilistId),
			);

			const opening = titles.find((title) => Franchise.#isSeason(title)) ?? titles[0];

			if (opening) {
				openings.add(opening);
			}
		}

		return [...openings];
	}

	get #forward() {
		const forward = new Set<number>();

		if (this.#selected) {
			forward.add(this.#selected.anilistId);
		}

		for (let changed = true; changed;) {
			changed = false;

			for (const [from, to] of this.#links) {
				if (forward.has(from) && !forward.has(to)) {
					forward.add(to);
					changed = true;
				}
			}
		}

		return forward;
	}

	get #origins() {
		const origins = new Set<number>();
		let frontier: number[] = [];

		if (this.#selected) {
			frontier = [this.#selected.anilistId];
		}

		while (frontier.length > 0) {
			const reached = frontier;

			const before = this.#links.flatMap(([from, to]) => {
				if (reached.includes(to)) {
					return [from];
				}

				return [];
			});

			frontier = before.filter((id) => !origins.has(id));

			for (const id of frontier) {
				origins.add(id);
			}
		}

		return origins;
	}

	#inWatchOrder(candidates: readonly FranchiseTitle[]) {
		const story: FranchiseTitle[] = [];
		const pending = [...candidates];
		let cyclic = false;

		while (pending.length) {
			const ready = pending.findIndex(
				(title) =>
					!this.#links.some(
						([from, to]) =>
							to === title.anilistId && pending.some((part) => part.anilistId === from),
					),
			);

			let taken = ready;

			if (ready === -1) {
				cyclic = true;
				taken = 0;
			}

			story.push(...pending.splice(taken, 1));
		}

		// Release order: a side story made later is written for viewers of every season before
		// it.
		const seasons = story.toSorted((left, right) =>
			(left.startDate ?? "9999").localeCompare(right.startDate ?? "9999"),
		);

		return {
			cyclic,
			seasons,
		};
	}

	#specials(seasons: readonly FranchiseTitle[]) {
		/** The most episodes a special that belongs to the season before it has. */
		const specialEpisodeLimit = 2;

		const seasonOf = new Map<number, FranchiseTitle>();

		for (const title of seasons) {
			if (title.format === null || !Franchise.#specialFormats.has(title.format)) {
				continue;
			}

			if (title.episodeCount > specialEpisodeLimit) {
				continue;
			}

			const prequels = seasons.filter((season) =>
				this.#links.some(([from, to]) => from === season.anilistId && to === title.anilistId),
			);

			const [prequel] = prequels;

			if (prequels.length !== 1 || !prequel) {
				continue;
			}

			let season = seasonOf.get(prequel.anilistId);

			if (Franchise.#isSeason(prequel)) {
				season = prequel;
			}

			if (season) {
				seasonOf.set(title.anilistId, season);
			}
		}

		return seasonOf;
	}
}
