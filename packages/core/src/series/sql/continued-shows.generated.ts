/** Types generated for queries found in "src/series/sql/continued-shows.sql" */
import { PreparedQuery } from '@pgtyped/runtime';

/** 'ContinuedShows' parameters type */
export interface IContinuedShowsParams {
  anilistIds: readonly (number)[];
}

/** 'ContinuedShows' return type */
export interface IContinuedShowsResult {
  anilistId: number;
  backdropUrl: string | null;
  backdropUrlOverride: string | null;
  english: string | null;
  key: string;
  logoOffsetX: number | null;
  logoOffsetY: number | null;
  logoScale: number | null;
  logoUrl: string | null;
  logoUrlOverride: string | null;
  native: string | null;
  romaji: string | null;
  showEnglish: string | null;
  showNative: string | null;
  showRomaji: string | null;
}

/** 'ContinuedShows' query type */
export interface IContinuedShowsQuery {
  params: IContinuedShowsParams;
  result: IContinuedShowsResult;
}

const continuedShowsIR: any = {"usedParamSet":{"anilistIds":true},"params":[{"name":"anilistIds","required":true,"transform":{"type":"array_spread"},"locs":[{"a":423,"b":434}]}],"statement":"-- The TMDB shows that entries TMDB does not list may continue, one row per\n-- entry of the show, so the titles of both can be compared. `prequels` goes\n-- back through other entries TMDB does not list and through films, and ends at\n-- the first entry of a show on each way back.\nwith recursive prequels (start, id, distance) as (\n\tselect anilist_id, anilist_id, 0\n\tfrom series\n\twhere kind = 'standalone' and anilist_id in :anilistIds!\n\tunion\n\tselect prequels.start, related.anilist_id, prequels.distance + 1\n\tfrom prequels\n\tjoin series entry on entry.anilist_id = prequels.id\n\tjoin series_related related on related.series_id = entry.id\n\twhere related.relation = 'PREQUEL'\n\t\tand entry.kind <> 'tv'\n\t\t-- Ends a circle of prequels.\n\t\tand prequels.distance < 20\n)\nselect\n\tprequels.start as \"anilistId!\",\n\tseason.key as \"key!\",\n\tseason.backdrop_url as \"backdropUrl\",\n\tseason.logo_url as \"logoUrl\",\n\tchosen.backdrop_url_override as \"backdropUrlOverride\",\n\tchosen.logo_url_override as \"logoUrlOverride\",\n\tchosen.logo_offset_x as \"logoOffsetX?\",\n\tchosen.logo_offset_y as \"logoOffsetY?\",\n\tchosen.logo_scale as \"logoScale?\",\n\tentry_title.romaji as \"romaji\",\n\tentry_title.english as \"english\",\n\tentry_title.native as \"native\",\n\tshow_title.romaji as \"showRomaji\",\n\tshow_title.english as \"showEnglish\",\n\tshow_title.native as \"showNative\"\nfrom prequels\njoin series season on season.anilist_id = prequels.id and season.kind = 'tv'\njoin anime_search entry_title on entry_title.anilist_id = prequels.start\njoin series listed on listed.key = season.key\njoin anime_search show_title on show_title.anilist_id = listed.anilist_id\nleft join title_artwork chosen on chosen.key = season.key\norder by prequels.distance, season.start_date desc nulls last, season.anilist_id"};

/**
 * Query generated from SQL:
 * ```
 * -- The TMDB shows that entries TMDB does not list may continue, one row per
 * -- entry of the show, so the titles of both can be compared. `prequels` goes
 * -- back through other entries TMDB does not list and through films, and ends at
 * -- the first entry of a show on each way back.
 * with recursive prequels (start, id, distance) as (
 * 	select anilist_id, anilist_id, 0
 * 	from series
 * 	where kind = 'standalone' and anilist_id in :anilistIds!
 * 	union
 * 	select prequels.start, related.anilist_id, prequels.distance + 1
 * 	from prequels
 * 	join series entry on entry.anilist_id = prequels.id
 * 	join series_related related on related.series_id = entry.id
 * 	where related.relation = 'PREQUEL'
 * 		and entry.kind <> 'tv'
 * 		-- Ends a circle of prequels.
 * 		and prequels.distance < 20
 * )
 * select
 * 	prequels.start as "anilistId!",
 * 	season.key as "key!",
 * 	season.backdrop_url as "backdropUrl",
 * 	season.logo_url as "logoUrl",
 * 	chosen.backdrop_url_override as "backdropUrlOverride",
 * 	chosen.logo_url_override as "logoUrlOverride",
 * 	chosen.logo_offset_x as "logoOffsetX?",
 * 	chosen.logo_offset_y as "logoOffsetY?",
 * 	chosen.logo_scale as "logoScale?",
 * 	entry_title.romaji as "romaji",
 * 	entry_title.english as "english",
 * 	entry_title.native as "native",
 * 	show_title.romaji as "showRomaji",
 * 	show_title.english as "showEnglish",
 * 	show_title.native as "showNative"
 * from prequels
 * join series season on season.anilist_id = prequels.id and season.kind = 'tv'
 * join anime_search entry_title on entry_title.anilist_id = prequels.start
 * join series listed on listed.key = season.key
 * join anime_search show_title on show_title.anilist_id = listed.anilist_id
 * left join title_artwork chosen on chosen.key = season.key
 * order by prequels.distance, season.start_date desc nulls last, season.anilist_id
 * ```
 */
export const continuedShows = new PreparedQuery<IContinuedShowsParams,IContinuedShowsResult>(continuedShowsIR);


