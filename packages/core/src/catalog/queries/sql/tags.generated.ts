/** Types generated for queries found in "src/catalog/queries/sql/tags.sql" */
import { PreparedQuery } from '@pgtyped/runtime';

/** 'StoreTags' parameters type */
export interface IStoreTagsParams {
  anilistIds: string;
  tags: string;
}

/** 'StoreTags' return type */
export type IStoreTagsResult = void;

/** 'StoreTags' query type */
export interface IStoreTagsQuery {
  params: IStoreTagsParams;
  result: IStoreTagsResult;
}

const storeTagsIR: any = {"usedParamSet":{"tags":true,"anilistIds":true},"params":[{"name":"tags","required":true,"transform":{"type":"scalar"},"locs":[{"a":529,"b":534}]},{"name":"anilistIds","required":true,"transform":{"type":"scalar"},"locs":[{"a":807,"b":818}]}],"statement":"-- Makes the stored tags of some entries the ones AniList lists for them:\n-- removes those it no longer lists, adds new ones, and rewrites those that\n-- changed.\n--\n-- The entries and tags come as JSON, so the statement reads the same however\n-- many there are. Postgres keeps every distinct statement on the connection\n-- that ran it, and Bun's client does too, so a statement with a placeholder\n-- per tag leaves one more behind for nearly every page a sync reads.\nwith listed as (\n\tselect *\n\tfrom jsonb_to_recordset(cast(cast(:tags! as text) as jsonb)) as tag(\n\t\t\"anilistId\" integer,\n\t\ttag text,\n\t\trank integer,\n\t\tspoiler boolean,\n\t\tadult boolean\n\t)\n),\ngone as (\n\tdelete from anime_search_tag stored\n\twhere stored.anilist_id in (\n\t\t\tselect cast(id as integer)\n\t\t\tfrom jsonb_array_elements_text(cast(cast(:anilistIds! as text) as jsonb)) id\n\t\t)\n\t\tand not exists (\n\t\t\tselect 1\n\t\t\tfrom listed\n\t\t\twhere listed.\"anilistId\" = stored.anilist_id and listed.tag = stored.tag\n\t\t)\n)\ninsert into anime_search_tag as stored (anilist_id, tag, rank, spoiler, adult)\nselect \"anilistId\", tag, rank, spoiler, adult\nfrom listed\non conflict (anilist_id, tag) do update\nset rank = excluded.rank, spoiler = excluded.spoiler, adult = excluded.adult\nwhere (stored.rank, stored.spoiler, stored.adult)\n\tis distinct from (excluded.rank, excluded.spoiler, excluded.adult)"};

/**
 * Query generated from SQL:
 * ```
 * -- Makes the stored tags of some entries the ones AniList lists for them:
 * -- removes those it no longer lists, adds new ones, and rewrites those that
 * -- changed.
 * --
 * -- The entries and tags come as JSON, so the statement reads the same however
 * -- many there are. Postgres keeps every distinct statement on the connection
 * -- that ran it, and Bun's client does too, so a statement with a placeholder
 * -- per tag leaves one more behind for nearly every page a sync reads.
 * with listed as (
 * 	select *
 * 	from jsonb_to_recordset(cast(cast(:tags! as text) as jsonb)) as tag(
 * 		"anilistId" integer,
 * 		tag text,
 * 		rank integer,
 * 		spoiler boolean,
 * 		adult boolean
 * 	)
 * ),
 * gone as (
 * 	delete from anime_search_tag stored
 * 	where stored.anilist_id in (
 * 			select cast(id as integer)
 * 			from jsonb_array_elements_text(cast(cast(:anilistIds! as text) as jsonb)) id
 * 		)
 * 		and not exists (
 * 			select 1
 * 			from listed
 * 			where listed."anilistId" = stored.anilist_id and listed.tag = stored.tag
 * 		)
 * )
 * insert into anime_search_tag as stored (anilist_id, tag, rank, spoiler, adult)
 * select "anilistId", tag, rank, spoiler, adult
 * from listed
 * on conflict (anilist_id, tag) do update
 * set rank = excluded.rank, spoiler = excluded.spoiler, adult = excluded.adult
 * where (stored.rank, stored.spoiler, stored.adult)
 * 	is distinct from (excluded.rank, excluded.spoiler, excluded.adult)
 * ```
 */
export const storeTags = new PreparedQuery<IStoreTagsParams,IStoreTagsResult>(storeTagsIR);


