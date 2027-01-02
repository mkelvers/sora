/** Types generated for queries found in "src/playback/episodes/sql/later-parts.sql" */
import { PreparedQuery } from '@pgtyped/runtime';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** 'LaterParts' parameters type */
export interface ILaterPartsParams {
  anilistId: number;
  provider: string;
}

/** 'LaterParts' return type */
export interface ILaterPartsResult {
  anilistId: number;
  episodes: number | null;
  isNext: boolean;
  offset: number | null;
  seriesId: string;
  units: Json;
}

/** 'LaterParts' query type */
export interface ILaterPartsQuery {
  params: ILaterPartsParams;
  result: ILaterPartsResult;
}

const laterPartsIR: any = {"usedParamSet":{"anilistId":true,"provider":true},"params":[{"name":"anilistId","required":true,"transform":{"type":"scalar"},"locs":[{"a":393,"b":403},{"a":741,"b":751},{"a":1509,"b":1519}]},{"name":"provider","required":true,"transform":{"type":"scalar"},"locs":[{"a":1280,"b":1289},{"a":1447,"b":1456},{"a":1540,"b":1549}]}],"statement":"-- Every part that follows an AniList entry, has a page of its own and has a\n-- list from the provider, nearest first.\n--\n-- `place` is limited because AniList's sequels can run in a circle, which would\n-- never end.\nwith recursive part (id, place) as (\n\tselect related.anilist_id, 1\n\tfrom series_related related\n\tjoin series lister on lister.id = related.series_id\n\twhere lister.anilist_id = :anilistId! and related.relation = 'SEQUEL'\n\tunion\n\tselect related.anilist_id, part.place + 1\n\tfrom part\n\tjoin series lister on lister.anilist_id = part.id\n\tjoin series_related related on related.series_id = lister.id\n\twhere related.relation = 'SEQUEL' and part.place < 20\n),\nnearest (id, place) as (\n\tselect id, min(place)\n\tfrom part\n\twhere id <> :anilistId!\n\tgroup by id\n)\nselect\n\tnearest.id as \"anilistId!\",\n\tseries.id as \"seriesId!\",\n\tnearest.place = 1 as \"isNext!\",\n\tanime_search.episodes,\n\t-- Where the part starts in the series of the provider it shares with the\n\t-- entry, if it shares one.\n\tcase when mapping.provider_media_id = own.provider_media_id then nullif(mapping.episode_offset, 0) end as \"offset\",\n\tlisted.units as \"units!\"\nfrom nearest\njoin series on series.anilist_id = nearest.id\njoin provider_episodes listed on listed.anilist_id = nearest.id and listed.provider = :provider!\nleft join anime_search on anime_search.anilist_id = nearest.id\nleft join provider_mapping mapping on mapping.anilist_id = nearest.id and mapping.provider = :provider!\nleft join provider_mapping own on own.anilist_id = :anilistId! and own.provider = :provider!\norder by nearest.place, nearest.id"};

/**
 * Query generated from SQL:
 * ```
 * -- Every part that follows an AniList entry, has a page of its own and has a
 * -- list from the provider, nearest first.
 * --
 * -- `place` is limited because AniList's sequels can run in a circle, which would
 * -- never end.
 * with recursive part (id, place) as (
 * 	select related.anilist_id, 1
 * 	from series_related related
 * 	join series lister on lister.id = related.series_id
 * 	where lister.anilist_id = :anilistId! and related.relation = 'SEQUEL'
 * 	union
 * 	select related.anilist_id, part.place + 1
 * 	from part
 * 	join series lister on lister.anilist_id = part.id
 * 	join series_related related on related.series_id = lister.id
 * 	where related.relation = 'SEQUEL' and part.place < 20
 * ),
 * nearest (id, place) as (
 * 	select id, min(place)
 * 	from part
 * 	where id <> :anilistId!
 * 	group by id
 * )
 * select
 * 	nearest.id as "anilistId!",
 * 	series.id as "seriesId!",
 * 	nearest.place = 1 as "isNext!",
 * 	anime_search.episodes,
 * 	-- Where the part starts in the series of the provider it shares with the
 * 	-- entry, if it shares one.
 * 	case when mapping.provider_media_id = own.provider_media_id then nullif(mapping.episode_offset, 0) end as "offset",
 * 	listed.units as "units!"
 * from nearest
 * join series on series.anilist_id = nearest.id
 * join provider_episodes listed on listed.anilist_id = nearest.id and listed.provider = :provider!
 * left join anime_search on anime_search.anilist_id = nearest.id
 * left join provider_mapping mapping on mapping.anilist_id = nearest.id and mapping.provider = :provider!
 * left join provider_mapping own on own.anilist_id = :anilistId! and own.provider = :provider!
 * order by nearest.place, nearest.id
 * ```
 */
export const laterParts = new PreparedQuery<ILaterPartsParams,ILaterPartsResult>(laterPartsIR);


