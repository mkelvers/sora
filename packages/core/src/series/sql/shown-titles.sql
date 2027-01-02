/* @name StoredTitles */
-- The title every stored series is shown under, with the TMDB title it is
-- matched to. Only an entry without an official English title may need TMDB's
-- name, so the responses of the others are not read.
with mapped as (
	select
		series.anilist_id,
		series.title,
		mapping.media_type,
		mapping.season_number,
		case
			when entry.english is null
				then '/' || mapping.media_type || '/' || mapping.tmdb_id
		end as path
	from series
	join anime_search entry on entry.anilist_id = series.anilist_id
	left join tmdb_mapping mapping on mapping.anilist_id = series.anilist_id
),
named as (
	select distinct on (response.path)
		response.path,
		coalesce(response.data ->> 'name', response.data ->> 'title') as name
	from tmdb_response response
	where response.path in (select mapped.path from mapped)
	order by response.path, response.fetched_at desc
)
select
	mapped.anilist_id as "anilistId!",
	mapped.title as "title!",
	mapped.media_type as "tmdbKind",
	mapped.season_number as "tmdbSeason",
	named.name as "tmdbName"
from mapped
left join named on named.path = mapped.path;

/* @name TitleSources */
-- AniList's titles of some entries, with those of the entries their prequels
-- and sequels lead to. `near` lists the prequels and sequels of an entry that
-- is not stored yet, whose own relations the database does not hold.
with recursive listed as (
	select "anilistId" as id, near
	from jsonb_to_recordset(cast(cast(:entries! as text) as jsonb)) as entry(
		"anilistId" integer,
		near integer[]
	)
),
chain (entry, id) as (
	select listed.id, start.id
	from listed
	join anime_search entry on entry.anilist_id = listed.id and entry.english is null
	cross join lateral unnest(listed.near || listed.id) as start(id)
	union
	select chain.entry, step.id
	from chain
	cross join lateral (
		select related.anilist_id as id
		from series
		join series_related related on related.series_id = series.id
		where series.anilist_id = chain.id and related.relation in ('SEQUEL', 'PREQUEL')
		union all
		select series.anilist_id
		from series_related related
		join series on series.id = related.series_id
		where related.anilist_id = chain.id and related.relation in ('SEQUEL', 'PREQUEL')
	) step
),
relatives as (
	select
		chain.entry,
		array_agg(relative.english order by relative.anilist_id)
			filter (where relative.english is not null) as english,
		count(*) filter (
			where coalesce(relative.start_date, '9999') < coalesce(own.start_date, '9999')
		) as earlier
	from chain
	join anime_search own on own.anilist_id = chain.entry
	join anime_search relative on relative.anilist_id = chain.id
	where chain.id <> chain.entry
	group by chain.entry
)
select
	entry.anilist_id as "anilistId!",
	entry.english,
	entry.romaji,
	entry.native,
	entry.synonyms as "synonyms!",
	coalesce(relatives.english, '{}') as "relatives!",
	cast(coalesce(relatives.earlier, 0) as integer) as "predecessors!"
from listed
join anime_search entry on entry.anilist_id = listed.id
left join relatives on relatives.entry = listed.id;

/* @name StoreTitles */
update series
set title = shown.title
from jsonb_to_recordset(cast(cast(:titles! as text) as jsonb)) as shown("anilistId" integer, title text)
where series.anilist_id = shown."anilistId" and series.title <> shown.title;
