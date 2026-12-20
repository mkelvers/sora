/* @name StoreTags */
-- Makes the stored tags of some entries the ones AniList lists for them:
-- removes those it no longer lists, adds new ones, and rewrites those that
-- changed.
--
-- The entries and tags come as JSON, so the statement reads the same however
-- many there are. Postgres keeps every distinct statement on the connection
-- that ran it, and Bun's client does too, so a statement with a placeholder
-- per tag leaves one more behind for nearly every page a sync reads.
with listed as (
	select *
	from jsonb_to_recordset(cast(cast(:tags! as text) as jsonb)) as tag(
		"anilistId" integer,
		tag text,
		rank integer,
		spoiler boolean,
		adult boolean
	)
),
gone as (
	delete from anime_search_tag stored
	where stored.anilist_id in (
			select cast(id as integer)
			from jsonb_array_elements_text(cast(cast(:anilistIds! as text) as jsonb)) id
		)
		and not exists (
			select 1
			from listed
			where listed."anilistId" = stored.anilist_id and listed.tag = stored.tag
		)
)
insert into anime_search_tag as stored (anilist_id, tag, rank, spoiler, adult)
select "anilistId", tag, rank, spoiler, adult
from listed
on conflict (anilist_id, tag) do update
set rank = excluded.rank, spoiler = excluded.spoiler, adult = excluded.adult
where (stored.rank, stored.spoiler, stored.adult)
	is distinct from (excluded.rank, excluded.spoiler, excluded.adult);
