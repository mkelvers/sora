/*
  @name ContinuedShows
  @param anilistIds -> (...)
*/
-- The TMDB shows that entries TMDB does not list may continue, one row per
-- entry of the show, so the titles of both can be compared. `prequels` goes
-- back through other entries TMDB does not list and through films, and ends at
-- the first entry of a show on each way back.
with recursive prequels (start, id, distance) as (
	select anilist_id, anilist_id, 0
	from series
	where kind = 'standalone' and anilist_id in :anilistIds!
	union
	select prequels.start, related.anilist_id, prequels.distance + 1
	from prequels
	join series entry on entry.anilist_id = prequels.id
	join series_related related on related.series_id = entry.id
	where related.relation = 'PREQUEL'
		and entry.kind <> 'tv'
		-- Ends a circle of prequels.
		and prequels.distance < 20
)
select
	prequels.start as "anilistId!",
	season.key as "key!",
	season.backdrop_url as "backdropUrl",
	season.logo_url as "logoUrl",
	chosen.backdrop_url_override as "backdropUrlOverride",
	chosen.logo_url_override as "logoUrlOverride",
	chosen.logo_offset_x as "logoOffsetX?",
	chosen.logo_offset_y as "logoOffsetY?",
	chosen.logo_scale as "logoScale?",
	entry_title.romaji as "romaji",
	entry_title.english as "english",
	entry_title.native as "native",
	show_title.romaji as "showRomaji",
	show_title.english as "showEnglish",
	show_title.native as "showNative"
from prequels
join series season on season.anilist_id = prequels.id and season.kind = 'tv'
join anime_search entry_title on entry_title.anilist_id = prequels.start
join series listed on listed.key = season.key
join anime_search show_title on show_title.anilist_id = listed.anilist_id
left join title_artwork chosen on chosen.key = season.key
order by prequels.distance, season.start_date desc nulls last, season.anilist_id;
