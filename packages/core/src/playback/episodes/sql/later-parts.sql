/* @name LaterParts */
-- Every part that follows an AniList entry, has a page of its own and has a
-- list from the provider, nearest first.
--
-- `place` is limited because AniList's sequels can run in a circle, which would
-- never end.
with recursive part (id, place) as (
	select related.anilist_id, 1
	from series_related related
	join series lister on lister.id = related.series_id
	where lister.anilist_id = :anilistId! and related.relation = 'SEQUEL'
	union
	select related.anilist_id, part.place + 1
	from part
	join series lister on lister.anilist_id = part.id
	join series_related related on related.series_id = lister.id
	where related.relation = 'SEQUEL' and part.place < 20
),
nearest (id, place) as (
	select id, min(place)
	from part
	where id <> :anilistId!
	group by id
)
select
	nearest.id as "anilistId!",
	series.id as "seriesId!",
	nearest.place = 1 as "isNext!",
	anime_search.episodes,
	-- Where the part starts in the series of the provider it shares with the
	-- entry, if it shares one.
	case when mapping.provider_media_id = own.provider_media_id then nullif(mapping.episode_offset, 0) end as "offset",
	listed.units as "units!"
from nearest
join series on series.anilist_id = nearest.id
join provider_episodes listed on listed.anilist_id = nearest.id and listed.provider = :provider!
left join anime_search on anime_search.anilist_id = nearest.id
left join provider_mapping mapping on mapping.anilist_id = nearest.id and mapping.provider = :provider!
left join provider_mapping own on own.anilist_id = :anilistId! and own.provider = :provider!
order by nearest.place, nearest.id;
