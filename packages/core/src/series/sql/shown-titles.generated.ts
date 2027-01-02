/** Types generated for queries found in "src/series/sql/shown-titles.sql" */
import { PreparedQuery } from '@pgtyped/runtime';

export type tmdb_media_type = 'movie' | 'tv';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type stringArray = (string)[];

/** 'StoredTitles' parameters type */
export type IStoredTitlesParams = void;

/** 'StoredTitles' return type */
export interface IStoredTitlesResult {
  anilistId: number;
  title: string;
  tmdbKind: tmdb_media_type | null;
  tmdbName: string | null;
  tmdbSeason: number | null;
}

/** 'StoredTitles' query type */
export interface IStoredTitlesQuery {
  params: IStoredTitlesParams;
  result: IStoredTitlesResult;
}

const storedTitlesIR: any = {"usedParamSet":{},"params":[],"statement":"-- The title every stored series is shown under, with the TMDB title it is\n-- matched to. Only an entry without an official English title may need TMDB's\n-- name, so the responses of the others are not read.\nwith mapped as (\n\tselect\n\t\tseries.anilist_id,\n\t\tseries.title,\n\t\tmapping.media_type,\n\t\tmapping.season_number,\n\t\tcase\n\t\t\twhen entry.english is null\n\t\t\t\tthen '/' || mapping.media_type || '/' || mapping.tmdb_id\n\t\tend as path\n\tfrom series\n\tjoin anime_search entry on entry.anilist_id = series.anilist_id\n\tleft join tmdb_mapping mapping on mapping.anilist_id = series.anilist_id\n),\nnamed as (\n\tselect distinct on (response.path)\n\t\tresponse.path,\n\t\tcoalesce(response.data ->> 'name', response.data ->> 'title') as name\n\tfrom tmdb_response response\n\twhere response.path in (select mapped.path from mapped)\n\torder by response.path, response.fetched_at desc\n)\nselect\n\tmapped.anilist_id as \"anilistId!\",\n\tmapped.title as \"title!\",\n\tmapped.media_type as \"tmdbKind\",\n\tmapped.season_number as \"tmdbSeason\",\n\tnamed.name as \"tmdbName\"\nfrom mapped\nleft join named on named.path = mapped.path"};

/**
 * Query generated from SQL:
 * ```
 * -- The title every stored series is shown under, with the TMDB title it is
 * -- matched to. Only an entry without an official English title may need TMDB's
 * -- name, so the responses of the others are not read.
 * with mapped as (
 * 	select
 * 		series.anilist_id,
 * 		series.title,
 * 		mapping.media_type,
 * 		mapping.season_number,
 * 		case
 * 			when entry.english is null
 * 				then '/' || mapping.media_type || '/' || mapping.tmdb_id
 * 		end as path
 * 	from series
 * 	join anime_search entry on entry.anilist_id = series.anilist_id
 * 	left join tmdb_mapping mapping on mapping.anilist_id = series.anilist_id
 * ),
 * named as (
 * 	select distinct on (response.path)
 * 		response.path,
 * 		coalesce(response.data ->> 'name', response.data ->> 'title') as name
 * 	from tmdb_response response
 * 	where response.path in (select mapped.path from mapped)
 * 	order by response.path, response.fetched_at desc
 * )
 * select
 * 	mapped.anilist_id as "anilistId!",
 * 	mapped.title as "title!",
 * 	mapped.media_type as "tmdbKind",
 * 	mapped.season_number as "tmdbSeason",
 * 	named.name as "tmdbName"
 * from mapped
 * left join named on named.path = mapped.path
 * ```
 */
export const storedTitles = new PreparedQuery<IStoredTitlesParams,IStoredTitlesResult>(storedTitlesIR);


/** 'TitleSources' parameters type */
export interface ITitleSourcesParams {
  entries: string;
}

/** 'TitleSources' return type */
export interface ITitleSourcesResult {
  anilistId: number;
  english: string | null;
  native: string | null;
  predecessors: number;
  relatives: stringArray;
  romaji: string | null;
  synonyms: Json;
}

/** 'TitleSources' query type */
export interface ITitleSourcesQuery {
  params: ITitleSourcesParams;
  result: ITitleSourcesResult;
}

const titleSourcesIR: any = {"usedParamSet":{"entries":true},"params":[{"name":"entries","required":true,"transform":{"type":"scalar"},"locs":[{"a":321,"b":329}]}],"statement":"-- AniList's titles of some entries, with those of the entries their prequels\n-- and sequels lead to. `near` lists the prequels and sequels of an entry that\n-- is not stored yet, whose own relations the database does not hold.\nwith recursive listed as (\n\tselect \"anilistId\" as id, near\n\tfrom jsonb_to_recordset(cast(cast(:entries! as text) as jsonb)) as entry(\n\t\t\"anilistId\" integer,\n\t\tnear integer[]\n\t)\n),\nchain (entry, id) as (\n\tselect listed.id, start.id\n\tfrom listed\n\tjoin anime_search entry on entry.anilist_id = listed.id and entry.english is null\n\tcross join lateral unnest(listed.near || listed.id) as start(id)\n\tunion\n\tselect chain.entry, step.id\n\tfrom chain\n\tcross join lateral (\n\t\tselect related.anilist_id as id\n\t\tfrom series\n\t\tjoin series_related related on related.series_id = series.id\n\t\twhere series.anilist_id = chain.id and related.relation in ('SEQUEL', 'PREQUEL')\n\t\tunion all\n\t\tselect series.anilist_id\n\t\tfrom series_related related\n\t\tjoin series on series.id = related.series_id\n\t\twhere related.anilist_id = chain.id and related.relation in ('SEQUEL', 'PREQUEL')\n\t) step\n),\nrelatives as (\n\tselect\n\t\tchain.entry,\n\t\tarray_agg(relative.english order by relative.anilist_id)\n\t\t\tfilter (where relative.english is not null) as english,\n\t\tcount(*) filter (\n\t\t\twhere coalesce(relative.start_date, '9999') < coalesce(own.start_date, '9999')\n\t\t) as earlier\n\tfrom chain\n\tjoin anime_search own on own.anilist_id = chain.entry\n\tjoin anime_search relative on relative.anilist_id = chain.id\n\twhere chain.id <> chain.entry\n\tgroup by chain.entry\n)\nselect\n\tentry.anilist_id as \"anilistId!\",\n\tentry.english,\n\tentry.romaji,\n\tentry.native,\n\tentry.synonyms as \"synonyms!\",\n\tcoalesce(relatives.english, '{}') as \"relatives!\",\n\tcast(coalesce(relatives.earlier, 0) as integer) as \"predecessors!\"\nfrom listed\njoin anime_search entry on entry.anilist_id = listed.id\nleft join relatives on relatives.entry = listed.id"};

/**
 * Query generated from SQL:
 * ```
 * -- AniList's titles of some entries, with those of the entries their prequels
 * -- and sequels lead to. `near` lists the prequels and sequels of an entry that
 * -- is not stored yet, whose own relations the database does not hold.
 * with recursive listed as (
 * 	select "anilistId" as id, near
 * 	from jsonb_to_recordset(cast(cast(:entries! as text) as jsonb)) as entry(
 * 		"anilistId" integer,
 * 		near integer[]
 * 	)
 * ),
 * chain (entry, id) as (
 * 	select listed.id, start.id
 * 	from listed
 * 	join anime_search entry on entry.anilist_id = listed.id and entry.english is null
 * 	cross join lateral unnest(listed.near || listed.id) as start(id)
 * 	union
 * 	select chain.entry, step.id
 * 	from chain
 * 	cross join lateral (
 * 		select related.anilist_id as id
 * 		from series
 * 		join series_related related on related.series_id = series.id
 * 		where series.anilist_id = chain.id and related.relation in ('SEQUEL', 'PREQUEL')
 * 		union all
 * 		select series.anilist_id
 * 		from series_related related
 * 		join series on series.id = related.series_id
 * 		where related.anilist_id = chain.id and related.relation in ('SEQUEL', 'PREQUEL')
 * 	) step
 * ),
 * relatives as (
 * 	select
 * 		chain.entry,
 * 		array_agg(relative.english order by relative.anilist_id)
 * 			filter (where relative.english is not null) as english,
 * 		count(*) filter (
 * 			where coalesce(relative.start_date, '9999') < coalesce(own.start_date, '9999')
 * 		) as earlier
 * 	from chain
 * 	join anime_search own on own.anilist_id = chain.entry
 * 	join anime_search relative on relative.anilist_id = chain.id
 * 	where chain.id <> chain.entry
 * 	group by chain.entry
 * )
 * select
 * 	entry.anilist_id as "anilistId!",
 * 	entry.english,
 * 	entry.romaji,
 * 	entry.native,
 * 	entry.synonyms as "synonyms!",
 * 	coalesce(relatives.english, '{}') as "relatives!",
 * 	cast(coalesce(relatives.earlier, 0) as integer) as "predecessors!"
 * from listed
 * join anime_search entry on entry.anilist_id = listed.id
 * left join relatives on relatives.entry = listed.id
 * ```
 */
export const titleSources = new PreparedQuery<ITitleSourcesParams,ITitleSourcesResult>(titleSourcesIR);


/** 'StoreTitles' parameters type */
export interface IStoreTitlesParams {
  titles: string;
}

/** 'StoreTitles' return type */
export type IStoreTitlesResult = void;

/** 'StoreTitles' query type */
export interface IStoreTitlesQuery {
  params: IStoreTitlesParams;
  result: IStoreTitlesResult;
}

const storeTitlesIR: any = {"usedParamSet":{"titles":true},"params":[{"name":"titles","required":true,"transform":{"type":"scalar"},"locs":[{"a":72,"b":79}]}],"statement":"update series\nset title = shown.title\nfrom jsonb_to_recordset(cast(cast(:titles! as text) as jsonb)) as shown(\"anilistId\" integer, title text)\nwhere series.anilist_id = shown.\"anilistId\" and series.title <> shown.title"};

/**
 * Query generated from SQL:
 * ```
 * update series
 * set title = shown.title
 * from jsonb_to_recordset(cast(cast(:titles! as text) as jsonb)) as shown("anilistId" integer, title text)
 * where series.anilist_id = shown."anilistId" and series.title <> shown.title
 * ```
 */
export const storeTitles = new PreparedQuery<IStoreTitlesParams,IStoreTitlesResult>(storeTitlesIR);


