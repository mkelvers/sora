import type { AnimeFormat } from "../catalog/models/anime";
import type { TmdbEpisode, TmdbEpisodeGroup, TmdbMovieResult, TmdbShow } from "../tmdb/resources";
import { AirDate } from "./air-date";
import { Arrangement } from "./arrangement";
import { EpisodeTrack } from "./episode-track";
import type { TmdbEpisodeRef } from "./episode-track";
import { Runtime } from "./runtime";
import { TitleText } from "./title-text";

/** An AniList entry reduced to the facts matching uses. */
export interface MatchSubject {
	format: AnimeFormat | null;
	/** Every known title: English, romaji, and native first, then synonyms. */
	titles: string[];
	/** How many leading entries of `titles` are primary titles rather than synonyms. */
	primaryTitleCount: number;
	/** `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`. Only full dates are compared day by day. */
	startDate: string | null;
	endDate: string | null;
	/** Planned episode count, or the number aired so far when the total is unknown. */
	episodes: number | null;
	/** Highest playable episode number from AniKoto, preferred over AniList's count. */
	playbackEpisodes?: number | null;
	/** AniKoto's episode titles by episode number, which decide how specials pair up; see {@link alignWithPlayback}. */
	playbackTitles?: ReadonlyMap<number, string>;
	/**
	 * `YYYY-MM-DD` before which none of the entry's episodes aired. For an
	 * entry AniList lists as not yet released it is the day matching runs,
	 * since AniList releases an entry once its first episode airs; otherwise
	 * `null`, since TMDB may date an entry's episodes before AniList does.
	 */
	airsFrom: string | null;
	/** Typical episode length in minutes. */
	durationMinutes: number | null;
}

/** One AniList episode and the TMDB episode it corresponds to. */
export interface EpisodeLink extends TmdbEpisodeRef {
	anilistEpisode: number;
}

/** Where a prequel's regular episodes run in a TMDB show. */
export interface PrequelRun {
	first: TmdbEpisodeRef;
	last: TmdbEpisodeRef;
}

/** A TMDB show that might contain the subject. */
export interface ShowCandidate {
	show: Pick<TmdbShow, "id" | "name" | "originalName" | "episodes">;
	/**
	 * Whether the subject's prequel or parent maps to this show. Franchises
	 * keep their seasons and specials together, so such a show is preferred
	 * over a same-dated duplicate entry elsewhere on TMDB.
	 */
	isFranchiseShow: boolean;
	/**
	 * The first and last TMDB episodes of the subject's direct prequel, when
	 * the prequel is a regular season of this show. A sequel usually starts
	 * right after it, which places it even when TMDB has no air dates.
	 */
	prequel: PrequelRun | null;
}

/** Where the subject sits on TMDB, with the evidence behind it. */
export type Placement =
	| {
			mediaType: "tv";
			tmdbId: number;
			/** The subject's episodes that TMDB lists, in order. Never empty. */
			episodes: EpisodeLink[];
			method: "air-date" | "continuation" | "title" | "episode-group" | "compilation";
			score: number;
	  }
	| {
			mediaType: "movie";
			tmdbId: number;
			method: "hint" | "release-date" | "title" | "continuation";
			score: number;
	  };

/**
 * The lowest score {@link placeInShow} accepts.
 *
 * A same-day start alone clears it; a start a week off needs a matching end
 * date or a prequel to back it up.
 */
const minimumShowScore = 70;

/** How far a TMDB start may drift from AniList's before it is not considered at all. */
const startWindowDays = 10;

/** Episodes airing this long after the AniList end date belong to something else. */
const endGraceDays = 3;

/**
 * Without a known length, an entry is assumed to end at the first break in
 * weekly broadcasts longer than this.
 */
const broadcastBreakDays = 45;

/**
 * Episode lengths further apart than this factor are different kinds of
 * content, such as a two-minute short against a full episode. A double-length
 * premiere stays within it.
 */
const regularRuntimeTolerance = 2.2;

/**
 * Specials interleave extras of every length, so their runtimes must agree
 * more closely: a 13-minute picture drama is not a 25-minute OVA episode.
 */
const specialsRuntimeTolerance = 1.6;

/**
 * A title-only film match may still differ this much in release date, which
 * covers festival premieres ahead of the theatrical run but not a bonus short
 * released months after its film.
 */
const releaseWindowDays = 120;

export const titleSimilarity = (left: string, right: string) => {
	const a = new TitleText(left).bigrams;
	const b = new TitleText(right).bigrams;

	if (a.size === 0 || b.size === 0) {
		return 0;
	}

	let shared = 0;

	for (const [gram, count] of a) {
		shared += Math.min(count, b.get(gram) ?? 0);
	}

	const total = [...a.values(), ...b.values()].reduce((sum, count) => sum + count, 0);

	return (2 * shared) / total;
};

export const bestSimilarity = (
	left: readonly string[],
	right: readonly string[],
	options: {
		sameNumbers?: boolean;
	} = {},
) => {
	let best = 0;

	for (const a of left) {
		for (const b of right) {
			if (!options.sameNumbers || new TitleText(a).numbers === new TitleText(b).numbers) {
				best = Math.max(best, titleSimilarity(a, b));
			}
		}
	}

	return best;
};

class ShowMatch {
	/** The entry as AniList describes it. */
	readonly #source: MatchSubject;

	/** The entry with AniKoto's playable count as its episode count, when known. */
	readonly #subject: MatchSubject;

	readonly #candidate: ShowCandidate;
	readonly #start: number | null;
	readonly #end: number | null;
	readonly #nameSimilarity: number;

	constructor(source: MatchSubject, candidate: ShowCandidate) {
		this.#source = source;

		this.#subject = {
			...source,
			episodes: source.playbackEpisodes ?? source.episodes,
		};

		this.#candidate = candidate;
		this.#start = new AirDate(this.#subject.startDate).day;
		this.#end = new AirDate(this.#subject.endDate).day;

		this.#nameSimilarity = bestSimilarity(this.#subject.titles, [
			candidate.show.name,
			candidate.show.originalName,
		]);
	}

	get placement(): Placement | null {
		const candidate = this.#candidate;
		const episodes = new EpisodeTrack(candidate.show.episodes);
		const tracks = [episodes.regular, episodes.specials];

		let best: Placement | null = null;

		for (const track of tracks) {
			const isRegular = track[0] !== undefined && track[0].season_number > 0;

			const { prequel } = candidate;
			const follows = isRegular && prequel && !this.#airsLate(track, prequel.first);
			let continuation: number | null = null;

			if (follows) {
				continuation = new EpisodeTrack(track).after(prequel.last);
			}

			for (const index of this.#starts(track, continuation)) {
				if (continuation !== null && index < continuation) {
					// The prequel already occupies these episodes.
					continue;
				}

				const placement = this.#runAt(track, isRegular, index, index === continuation);

				if (placement && placement.score > (best?.score ?? Number.NEGATIVE_INFINITY)) {
					best = placement;
				}
			}
		}

		return (
			best ??
			this.#compiledShorts() ??
			this.#byTitle() ??
			this.#withinBroadcast() ??
			this.#delayedStreaming() ??
			this.#specialByTitle() ??
			this.#specialsByEnd()
		);
	}

	get #episodic(): boolean {
		const { format } = this.#subject;

		return format === "TV" || format === "TV_SHORT" || format === "ONA" || format === null;
	}

	get #namesAgree(): boolean {
		const subject = this.#subject;
		const { show } = this.#candidate;

		return (
			bestSimilarity(
				subject.titles.slice(0, subject.primaryTitleCount),
				[show.name, show.originalName],
				{
					sameNumbers: true,
				},
			) >= 0.9
		);
	}

	static #startScore(offset: number | null, isContinuation: boolean): number {
		if (offset === null) {
			if (isContinuation) {
				return 60;
			}

			return 0;
		}

		const distance = Math.abs(offset);

		if (distance <= 1) {
			return 100;
		}

		if (distance <= 3) {
			return 75;
		}

		if (distance <= 7) {
			return 50;
		}

		if (distance <= startWindowDays) {
			return 30;
		}

		return 0;
	}

	#endScore(lastAirDay: number | null): number {
		const end = this.#end;

		if (end === null || lastAirDay === null) {
			return 0;
		}

		const distance = Math.abs(lastAirDay - end);

		if (distance <= 1) {
			return 40;
		}

		if (distance <= 7) {
			return 20;
		}

		if (distance <= 30) {
			return 0;
		}

		return -40;
	}

	#airsLate(track: readonly TmdbEpisode[], first: TmdbEpisodeRef): boolean {
		const start = this.#start;
		const episode = track[new EpisodeTrack(track).position(first)];
		const airDay = new AirDate(episode?.air_date ?? null).day;

		// AniList orders prequels by story, so one told later can air after this entry.
		return airDay !== null && start !== null && airDay - start > startWindowDays;
	}

	#starts(track: readonly TmdbEpisode[], continuation: number | null): Set<number> {
		const start = this.#start;
		const indexes = new Set<number>();

		if (continuation !== null && continuation < track.length) {
			indexes.add(continuation);
		}

		if (start !== null) {
			let previousDay: number | null = null;

			for (const [index, episode] of track.entries()) {
				const airDate = new AirDate(episode.air_date);
				const airDay = airDate.day;

				if (airDay !== previousDay && airDate.within(start, startWindowDays)) {
					indexes.add(index);
				}

				previousDay = airDay;
			}
		}

		return indexes;
	}

	#startsOwnShow(track: readonly TmdbEpisode[], index: number): boolean {
		// A special airing the same week as a regular episode is not that episode.
		return (
			index === 0 &&
			!this.#candidate.isFranchiseShow &&
			new AirDate(track[index]?.air_date ?? null).within(this.#start, 1)
		);
	}

	#endsRun(
		airDay: number | null,
		previousDay: number | null,
		end: number | null,
		countsEpisodes: boolean,
	): boolean {
		const isPastEnd = airDay !== null && end !== null && airDay > end + endGraceDays;

		const continuesBroadcast =
			airDay !== null && previousDay !== null && airDay - previousDay <= broadcastBreakDays;

		if (isPastEnd && !(countsEpisodes && continuesBroadcast)) {
			return true;
		}

		return (
			airDay !== null &&
			previousDay !== null &&
			this.#subject.episodes === null &&
			end === null &&
			airDay - previousDay > broadcastBreakDays
		);
	}

	#pick(
		track: readonly TmdbEpisode[],
		index: number,
		end: number | null,
		isRegular: boolean,
	): TmdbEpisode[] {
		const subject = this.#subject;
		// AniList dates a double premiere to one day, where TMDB can list it a week apart.
		const countsEpisodes = isRegular && this.#episodic && subject.episodes !== null;
		const picked: TmdbEpisode[] = [];
		let previousDay: number | null = null;

		for (const episode of track.slice(index)) {
			if (subject.episodes !== null && picked.length >= subject.episodes) {
				break;
			}

			const airDay = new AirDate(episode.air_date).day;

			if (this.#endsRun(airDay, previousDay, end, countsEpisodes)) {
				break;
			}

			if (
				!isRegular &&
				!new Runtime(episode.runtime).agrees(subject.durationMinutes, specialsRuntimeTolerance)
			) {
				if (picked.length === 0) {
					// The run must start with one of the subject's own episodes.
					break;
				}

				continue;
			}

			picked.push(episode);
			previousDay = airDay ?? previousDay;
		}

		return picked;
	}

	#overflow(picked: readonly TmdbEpisode[]): TmdbEpisode[] {
		const subject = this.#subject;
		const end = this.#end;
		let missing = 0;

		if (subject.episodes !== null) {
			missing = subject.episodes - picked.length;
		}

		const lastAirDay = new AirDate(picked.at(-1)?.air_date ?? null).day;

		const unplaceable = missing <= 0 || end === null || lastAirDay === null;

		if (unplaceable) {
			return [];
		}

		// Such as Bakemonogatari's last three episodes, released online months later.
		return new EpisodeTrack(this.#candidate.show.episodes).specials
			.filter((episode) => {
				const airDay = new AirDate(episode.air_date).day;

				return (
					airDay !== null &&
					airDay > lastAirDay &&
					airDay <= end + endGraceDays &&
					new Runtime(episode.runtime).agrees(subject.durationMinutes, specialsRuntimeTolerance)
				);
			})
			.slice(0, missing);
	}

	#leading(
		picked: readonly TmdbEpisode[],
		startOffset: number | null,
	): {
		special: TmdbEpisode | null;
	} | null {
		const subject = this.#subject;
		const startsLate = startOffset !== null && startOffset >= 5 && startOffset <= startWindowDays;

		if (!startsLate) {
			return null;
		}

		// The special that is AniList's leading "episode 0": aired on the entry's
		// start date, a week before TMDB's first regular episode of it.
		const special =
			new EpisodeTrack(this.#candidate.show.episodes).specials.find((episode) =>
				new AirDate(episode.air_date).within(this.#start, 1),
			) ?? null;

		if (special) {
			return {
				special,
			};
		}

		// A late start alone can be a later broadcast of the same episode, so the count must
		// prove it.
		if (subject.episodes !== null && picked.length === subject.episodes - 1) {
			return {
				special: null,
			};
		}

		return null;
	}

	#runFrom(
		track: readonly TmdbEpisode[],
		isRegular: boolean,
		index: number,
		isContinuation: boolean,
	) {
		const subject = this.#subject;

		const mayTakeRegular =
			this.#episodic ||
			this.#startsOwnShow(track, index) ||
			// An OVA series continuing its franchise's show must also air when
			// that episode did; an OVA released between seasons is not the next season.
			(isContinuation &&
				new AirDate(track[index]?.air_date ?? null).within(this.#start, startWindowDays));

		if (isRegular && !mayTakeRegular) {
			return null;
		}

		const picked = this.#pick(track, index, this.#end, isRegular);

		if (isRegular) {
			picked.push(...this.#overflow(picked));
		}

		const isPartialOva =
			!this.#episodic && subject.episodes !== null && picked.length < subject.episodes;

		if (isRegular && isPartialOva) {
			// An OVA released all at once cannot be a run of weekly episodes
			// that mostly air after it ended.
			return null;
		}

		const [first] = picked;
		const last = picked.at(-1);

		if (first && new AirDate(first.air_date).before(subject.airsFrom)) {
			// A season that has not aired yet cannot be episodes that have.
			return null;
		}

		const isWrongLength =
			isRegular &&
			!new Runtime(new EpisodeTrack(picked).medianRuntime).agrees(
				subject.durationMinutes,
				regularRuntimeTolerance,
			);

		if (!first || !last) {
			return null;
		}

		if (isWrongLength) {
			return null;
		}

		return {
			first,
			last,
			picked,
		};
	}

	#runAt(
		track: readonly TmdbEpisode[],
		isRegular: boolean,
		index: number,
		isContinuation: boolean,
	): Placement | null {
		const subject = this.#subject;
		const candidate = this.#candidate;
		const start = this.#start;
		const run = this.#runFrom(track, isRegular, index, isContinuation);

		if (!run) {
			return null;
		}

		const { first, last, picked } = run;
		const firstAirDay = new AirDate(first.air_date).day;
		const lastAirDay = new AirDate(last.air_date).day;
		let startOffset: number | null = null;

		if (start !== null && firstAirDay !== null) {
			startOffset = firstAirDay - start;
		}

		let continuationBonus = 0;

		if (isContinuation) {
			continuationBonus = 40;
		}

		const evidence =
			ShowMatch.#startScore(startOffset, isContinuation) +
			continuationBonus +
			this.#endScore(lastAirDay);

		let coverage = 1;

		if (subject.episodes) {
			coverage = Math.min(picked.length / subject.episodes, 1);
		}

		let regularBonus = 0;

		if (isRegular) {
			regularBonus = 10;
		}

		let franchiseBonus = 0;

		if (candidate.isFranchiseShow) {
			franchiseBonus = 25;
		}

		const score =
			evidence * (0.5 + 0.5 * coverage) + regularBonus + franchiseBonus + 20 * this.#nameSimilarity;

		if (score < minimumShowScore) {
			return null;
		}

		let leading: {
			special: TmdbEpisode | null;
		} | null = null;

		if (isRegular) {
			leading = this.#leading(picked, startOffset);
		}

		const links: EpisodeLink[] = [];

		if (leading?.special) {
			links.push(...new EpisodeTrack([leading.special]).links());
		}

		let firstNumber = 1;

		if (leading) {
			firstNumber = 2;
		}

		links.push(...new EpisodeTrack(picked).links(firstNumber));

		let method: "air-date" | "continuation" = "continuation";

		if (startOffset !== null && Math.abs(startOffset) <= startWindowDays) {
			method = "air-date";
		}

		const placement: Placement = {
			episodes: links,
			mediaType: "tv",
			method,
			score,
			tmdbId: candidate.show.id,
		};

		return placement;
	}

	#compilationCounts() {
		const subject = this.#source;
		const { show } = this.#candidate;
		const { durationMinutes, episodes, playbackEpisodes } = subject;

		const notShort =
			subject.format !== "TV_SHORT" || !episodes || !playbackEpisodes || !durationMinutes;

		if (notShort) {
			return null;
		}

		if (episodes <= playbackEpisodes || episodes % playbackEpisodes !== 0) {
			return null;
		}

		const similarity = bestSimilarity(subject.titles.slice(0, subject.primaryTitleCount), [
			show.name,
			show.originalName,
		]);

		if (similarity < 0.95) {
			return null;
		}

		return {
			durationMinutes,
			episodes,
			playbackEpisodes,
		};
	}

	#compiledSeason(season: number, playbackEpisodes: number): TmdbEpisode[] | null {
		const subject = this.#source;

		const run = new EpisodeTrack(this.#candidate.show.episodes).regular.filter(
			(episode) => episode.season_number === season,
		);

		const [first] = run;
		const last = run.at(-1);
		const startOffset = new AirDate(subject.startDate).offset(first?.air_date ?? null);
		const endOffset = new AirDate(subject.endDate).offset(last?.air_date ?? null);

		const mismatched =
			!first ||
			!last ||
			run.length !== playbackEpisodes ||
			run.some((episode, index) => episode.episode_number !== index + 1 || !episode.runtime) ||
			new AirDate(first.air_date).before(subject.airsFrom) ||
			startOffset === null ||
			startOffset > startWindowDays ||
			endOffset === null ||
			endOffset > startWindowDays;

		if (mismatched) {
			return null;
		}

		return run;
	}

	#compiledShorts(): Placement | null {
		const candidate = this.#candidate;
		const counts = this.#compilationCounts();

		if (!counts) {
			return null;
		}

		const placements: Placement[] = [];
		const seasons = new Set(candidate.show.episodes.map((episode) => episode.season_number));

		for (const season of seasons) {
			if (season <= 0) {
				continue;
			}

			const run = this.#compiledSeason(season, counts.playbackEpisodes);

			if (!run) {
				continue;
			}

			const minutes = run.reduce((total, episode) => total + (episode.runtime ?? 0), 0);

			if (!new Runtime(minutes).agrees(counts.episodes * counts.durationMinutes, 1.2)) {
				continue;
			}

			placements.push({
				episodes: new EpisodeTrack(run).links(),
				mediaType: "tv",
				method: "compilation",
				score: 180,
				tmdbId: candidate.show.id,
			});
		}

		// More than one match leaves no telling which season it is.
		if (placements.length === 1) {
			return placements[0] ?? null;
		}

		return null;
	}

	#startsAlike(
		track: readonly TmdbEpisode[],
		regularCount: number,
		offset: number | null,
	): boolean {
		const subject = this.#subject;
		let windowDays = 31;

		if (subject.format === "ONA") {
			windowDays = 120;
		}

		if (offset !== null && offset <= windowDays) {
			return true;
		}

		const { year } = new AirDate(track[0]?.air_date ?? null);

		return (
			track.length === regularCount && year !== null && year === new AirDate(subject.startDate).year
		);
	}

	#byTitle(): Placement | null {
		const subject = this.#subject;
		const candidate = this.#candidate;
		const { regular } = new EpisodeTrack(candidate.show.episodes);
		const firstSeason = regular[0]?.season_number;
		const track = regular.filter((episode) => episode.season_number === firstSeason);
		const offset = new AirDate(subject.startDate).offset(track[0]?.air_date ?? null);

		const followsPrequel =
			candidate.prequel &&
			new EpisodeTrack(track).position(candidate.prequel.last) !== -1 &&
			!this.#airsLate(regular, candidate.prequel.first);

		if (followsPrequel) {
			return null;
		}

		const matches =
			this.#episodic &&
			this.#nameSimilarity >= 0.9 &&
			(track.length === regular.length || this.#namesAgree) &&
			subject.episodes !== null &&
			track.length === subject.episodes &&
			track[0] !== undefined &&
			!new AirDate(track[0].air_date).before(subject.airsFrom) &&
			new Runtime(new EpisodeTrack(track).medianRuntime).agrees(
				subject.durationMinutes,
				regularRuntimeTolerance,
			) &&
			this.#startsAlike(track, regular.length, offset);

		if (!matches) {
			return null;
		}

		return {
			episodes: new EpisodeTrack(track).links(),
			mediaType: "tv",
			method: "title",
			score: minimumShowScore,
			tmdbId: candidate.show.id,
		};
	}

	#withinBroadcast(): Placement | null {
		const subject = this.#subject;
		const candidate = this.#candidate;
		const start = this.#start;
		const end = this.#end;

		const unmatchable =
			!this.#episodic ||
			subject.episodes === null ||
			start === null ||
			end === null ||
			this.#nameSimilarity < 0.9;

		if (unmatchable) {
			return null;
		}

		const track = new EpisodeTrack(candidate.show.episodes).regular;
		const episodes = new EpisodeTrack(track);

		// TMDB only dates a rerun's new episodes, such as Haruhi Suzumiya's in 2009.
		const run = track.filter((episode) => {
			const airDay = new AirDate(episode.air_date).day;

			return airDay !== null && airDay >= start && airDay <= end + endGraceDays;
		});

		const [first] = run;
		let index = -1;

		if (first) {
			index = track.indexOf(first);
		}

		const mismatched =
			!first ||
			run.length !== subject.episodes ||
			run.some((episode, offset) => track[index + offset] !== episode) ||
			new AirDate(first.air_date).before(subject.airsFrom) ||
			!new Runtime(new EpisodeTrack(run).medianRuntime).agrees(
				subject.durationMinutes,
				regularRuntimeTolerance,
			);

		if (mismatched) {
			return null;
		}

		let prequelFirst = -1;
		let prequelLast = -1;

		if (candidate.prequel) {
			prequelFirst = episodes.position(candidate.prequel.first);
			prequelLast = episodes.position(candidate.prequel.last);
		}

		const overlaps =
			prequelFirst !== -1 &&
			prequelLast !== -1 &&
			index <= prequelLast &&
			index + run.length > prequelFirst;

		if (overlaps) {
			return null;
		}

		return {
			episodes: new EpisodeTrack(run).links(),
			mediaType: "tv",
			method: "air-date",
			score: minimumShowScore,
			tmdbId: candidate.show.id,
		};
	}

	#delayedStreaming(): Placement | null {
		const subject = this.#subject;
		const candidate = this.#candidate;

		if (subject.format !== "ONA" || !candidate.isFranchiseShow) {
			return null;
		}

		if (!candidate.prequel || !subject.episodes) {
			return null;
		}

		const track = new EpisodeTrack(candidate.show.episodes).regular;
		const start = this.#start;
		const index = new EpisodeTrack(track).after(candidate.prequel.last);
		let first: TmdbEpisode | undefined;

		if (index !== null) {
			first = track[index];
		}

		const firstDay = new AirDate(first?.air_date ?? null).day;

		if (!first || index === null) {
			return null;
		}

		if (start === null || firstDay === null) {
			return null;
		}

		if (new AirDate(first.air_date).before(subject.airsFrom)) {
			return null;
		}

		const delay = firstDay - start;

		if (delay <= startWindowDays || delay > 120) {
			return null;
		}

		if (this.#airsLate(track, candidate.prequel.first)) {
			return null;
		}

		const end = this.#end;

		const run = track
			.slice(index)
			.filter((episode) => episode.season_number === first.season_number);

		let delayedEnd: number | null = null;

		// A batch release's end date must not cut off its TV broadcast.
		if (end !== null) {
			delayedEnd = end + delay;
		}

		const picked = this.#pick(run, 0, delayedEnd, true);

		if (
			picked.length !== subject.episodes ||
			!new Runtime(new EpisodeTrack(picked).medianRuntime).agrees(
				subject.durationMinutes,
				regularRuntimeTolerance,
			)
		) {
			return null;
		}

		return {
			episodes: new EpisodeTrack(picked).links(),
			mediaType: "tv",
			method: "continuation",
			score: minimumShowScore + 25,
			tmdbId: candidate.show.id,
		};
	}

	#specialByTitle(): Placement | null {
		const subject = this.#subject;
		const candidate = this.#candidate;

		/** Shorter distinctive names, such as "OVA" or "Extra", are too generic to match specials by. */
		const shortestName = 6;

		/** How far a special matched by name may air from AniList's start date. */
		const windowDays = 365;

		if (!candidate.isFranchiseShow || this.#episodic) {
			return null;
		}

		const showNames = [candidate.show.name, candidate.show.originalName].map(
			(name) => new TitleText(name).normalized,
		);

		const names = subject.titles
			.slice(0, subject.primaryTitleCount)
			.flatMap((title) => {
				const { normalized } = new TitleText(title);
				const showName = showNames.find((name) => normalized.startsWith(`${name} `));

				if (showName) {
					return [normalized.slice(showName.length + 1)];
				}

				return [];
			})
			.filter((name) => name.length >= shortestName);

		const track = new EpisodeTrack(candidate.show.episodes).specials;
		const start = this.#start;

		// OVAs bundled with manga volumes have dates that disagree by months.
		const index = track.findIndex((episode) => {
			const airDay = new AirDate(episode.air_date).day;

			return (
				(start === null || airDay === null || Math.abs(airDay - start) <= windowDays) &&
				new Runtime(episode.runtime).agrees(subject.durationMinutes, specialsRuntimeTolerance) &&
				episode.name !== null &&
				bestSimilarity(names, [episode.name]) >= 0.9
			);
		});

		if (index === -1) {
			return null;
		}

		return {
			episodes: new EpisodeTrack(this.#pick(track, index, null, false)).links(),
			mediaType: "tv",
			method: "title",
			score: minimumShowScore,
			tmdbId: candidate.show.id,
		};
	}

	#specialsByEnd(): Placement | null {
		const subject = this.#subject;
		const candidate = this.#candidate;
		const start = this.#start;
		const end = this.#end;

		if (!candidate.isFranchiseShow || subject.episodes === null) {
			return null;
		}

		if (subject.episodes < 2) {
			return null;
		}

		if (start === null || end === null) {
			return null;
		}

		const run = new EpisodeTrack(candidate.show.episodes).specials.filter((episode) => {
			const airDay = new AirDate(episode.air_date).day;

			return (
				airDay !== null &&
				airDay >= start &&
				airDay <= end + 1 &&
				new Runtime(episode.runtime).agrees(subject.durationMinutes, specialsRuntimeTolerance)
			);
		});

		const [first] = run;
		const lastAirDay = new AirDate(run.at(-1)?.air_date ?? null).day;

		// TMDB can date a web series from a later release, so only the end dates agree.
		const isWholeRun =
			first !== undefined &&
			run.length === subject.episodes &&
			lastAirDay !== null &&
			lastAirDay >= end - 1 &&
			!new AirDate(first.air_date).before(subject.airsFrom);

		if (!isWholeRun) {
			return null;
		}

		return {
			episodes: new EpisodeTrack(run).links(),
			mediaType: "tv",
			method: "air-date",
			score: minimumShowScore,
			tmdbId: candidate.show.id,
		};
	}
}

export const placeInShow = (source: MatchSubject, candidate: ShowCandidate): Placement | null =>
	new ShowMatch(source, candidate).placement;

export const placeInGroups = (
	source: MatchSubject,
	show: Pick<TmdbShow, "id" | "episodes">,
	arrangements: readonly (readonly TmdbEpisodeGroup[])[],
): Placement | null => {
	const subject = {
		...source,
		episodes: source.playbackEpisodes ?? source.episodes,
	};

	if (!subject.episodes) {
		return null;
	}

	const placements = new Map<string, Placement>();

	for (const groups of arrangements) {
		const arrangement = new Arrangement(groups);

		for (const [index, group] of groups.entries()) {
			const similarity = bestSimilarity(
				subject.titles.slice(0, subject.primaryTitleCount),
				[group.name],
				{ sameNumbers: true },
			);

			if (similarity < 0.95) {
				continue;
			}

			const episodes = arrangement.combined(index, subject.episodes);
			const [first] = episodes;

			if (!first || episodes.length !== subject.episodes) {
				continue;
			}

			if (
				new AirDate(first.air_date).before(subject.airsFrom) ||
				!new AirDate(subject.startDate).agrees(first.air_date, 365)
			) {
				continue;
			}

			const run = new EpisodeTrack(episodes);

			if (
				!new Runtime(run.medianRuntime).agrees(subject.durationMinutes, regularRuntimeTolerance)
			) {
				continue;
			}

			if (!run.canonicalIn(show.episodes)) {
				continue;
			}

			const links = run.links();
			placements.set(JSON.stringify(links), {
				episodes: links,
				mediaType: "tv",
				method: "episode-group",
				score: 200 + 20 * similarity,
				tmdbId: show.id,
			});
		}
	}

	if (placements.size === 1) {
		return [...placements.values()][0] ?? null;
	}

	return null;
};

export const placeAsMovie = (
	subject: MatchSubject,
	movie: Pick<TmdbMovieResult, "id" | "title" | "original_title" | "release_date"> & {
		runtime?: number | null;
	},
	hinted = false,
): Placement | null => {
	let subjectMinutes: number | null = null;

	if (subject.durationMinutes !== null) {
		subjectMinutes = subject.durationMinutes * (subject.episodes ?? 1);
	}

	// Bonus shorts share their film's date and much of its title.
	if (!new Runtime(movie.runtime ?? null).agrees(subjectMinutes, regularRuntimeTolerance)) {
		return null;
	}

	// A hint names this film for this entry, so its date and title, which
	// differ when TMDB dates the film by its premiere, are not weighed.
	if (hinted) {
		return {
			mediaType: "movie",
			method: "hint",
			score: 200,
			tmdbId: movie.id,
		};
	}

	const movieTitles = [movie.title, movie.original_title];
	const similarity = bestSimilarity(subject.titles, movieTitles);
	const offset = new AirDate(subject.startDate).offset(movie.release_date);

	const released = offset !== null && offset <= 31;

	if (released && similarity >= 0.35) {
		return {
			mediaType: "movie",
			method: "release-date",
			score: 100 - offset + 60 * similarity,
			tmdbId: movie.id,
		};
	}

	// Synonyms often name the parent film, so a title-only match uses the
	// primary titles alone, and the titles must number the same instalment.
	const primarySimilarity = bestSimilarity(
		subject.titles.slice(0, subject.primaryTitleCount),
		movieTitles,
		{
			sameNumbers: true,
		},
	);

	if (
		primarySimilarity >= 0.92 &&
		new AirDate(subject.startDate).agrees(movie.release_date, releaseWindowDays)
	) {
		return {
			mediaType: "movie",
			method: "title",
			score: 30 + 60 * primarySimilarity,
			tmdbId: movie.id,
		};
	}

	return null;
};

export const placeAfterPrequel = (
	subject: MatchSubject,
	prequelId: number,
	parts: readonly TmdbMovieResult[],
): Placement | null => {
	const ordered = [...parts].toSorted(
		(left, right) =>
			(left.release_date ?? "9999").localeCompare(right.release_date ?? "9999") ||
			left.id - right.id,
	);

	const index = ordered.findIndex((part) => part.id === prequelId);
	let next: (typeof ordered)[number] | undefined;

	if (index !== -1) {
		next = ordered[index + 1];
	}

	if (!next) {
		return null;
	}

	// AniList often has an unreleased film in romaji only, so titles can't decide.
	if (new AirDate(subject.startDate).agrees(next.release_date, releaseWindowDays)) {
		return {
			mediaType: "movie",
			method: "continuation",
			score: minimumShowScore,
			tmdbId: next.id,
		};
	}

	return null;
};

export const continuesPastLinks = (
	show: Pick<TmdbShow, "episodes">,
	links: readonly EpisodeLink[],
) => {
	const last = links.at(-1);

	return (
		last !== undefined &&
		last.seasonNumber > 0 &&
		show.episodes.some(
			(episode) =>
				episode.season_number === last.seasonNumber && episode.episode_number > last.episodeNumber,
		)
	);
};

export const alignWithPlayback = (
	links: readonly EpisodeLink[],
	tmdbEpisodes: readonly TmdbEpisode[],
	playbackTitles: ReadonlyMap<number, string>,
): EpisodeLink[] => {
	/** The lowest similarity at which two titles may name the same episode. */
	const minimumSimilarity = 0.5;

	/** How much closer a pair's titles must be than either title is to any other. */
	const minimumMargin = 0.2;

	const names = new Map(
		tmdbEpisodes.flatMap((episode) => {
			if (episode.season_number !== 0) {
				return [];
			}

			return [[episode.episode_number, episode.name]];
		}),
	);

	const specials = links.filter((link) => link.seasonNumber === 0);

	const similarities = specials.map((special) => {
		const title = playbackTitles.get(special.anilistEpisode);

		return specials.map((claimed) => {
			const name = names.get(claimed.episodeNumber);

			if (!title || !name) {
				return 0;
			}

			return titleSimilarity(title, name);
		});
	});

	const column = (index: number) => similarities.map((row) => row[index] ?? 0);

	const isSingledOut = (scores: readonly number[], index: number) => {
		const score = scores[index] ?? 0;
		const rival = Math.max(0, ...scores.filter((_, other) => other !== index));

		return score >= minimumSimilarity && score - rival >= minimumMargin;
	};

	const chosen = similarities.map((row, index) => {
		const best = row.indexOf(Math.max(...row));

		// TMDB orders specials by release, and AniKoto numbers some by production.
		if (isSingledOut(row, best) && isSingledOut(column(best), index)) {
			return best;
		}

		return index;
	});

	if (new Set(chosen).size !== chosen.length) {
		return [...links];
	}

	const aligned = new Map(
		specials.flatMap((special, index) => {
			const claimed = specials[chosen[index] ?? index];

			if (!claimed) {
				return [];
			}

			return [
				[
					special.anilistEpisode,
					{
						anilistEpisode: special.anilistEpisode,
						episodeNumber: claimed.episodeNumber,
						seasonNumber: 0,
					},
				],
			];
		}),
	);

	return links.map((link) => aligned.get(link.anilistEpisode) ?? link);
};
