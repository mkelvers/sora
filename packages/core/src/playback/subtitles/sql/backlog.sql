/* @name Streaming */
-- Whether someone is playing an episode now. The player reports how far it
-- is every 10 seconds while it plays, and each report stamps the episode's
-- progress, so a stamp in the last three minutes means a stream is running,
-- or was until moments ago. A paused player reports nothing; its buffer is
-- full, so it downloads nothing either.
select exists (
	select 1
	from episode_progress
	where watched_at > now() - interval '3 minutes'
) as "streaming!";

/* @name NextTranscription */
-- The dub episode to listen to next, of those due: never listened to, or
-- failed long enough ago to try again, a day after the first failure and
-- twice as long after each one in a row after that, up to a month. One that
-- was heard, whether its speech matched or not, is not picked again until
-- playback finds the episode's encodes changed; see `backlog.forget`.
--
-- In order:
-- 1. Series a profile that plays dubs played in the last week, from the
--    episode it played last on, the most recently played series first. These
--    are `played`: they may run while someone streams.
-- 2. Series on a profile's watchlist as watching or planned, watching first,
--    then the latest added, each from its first episode.
-- 3. Dubs released in the last month, newest first.
-- 4. Every other dub, the most popular anime first.
-- Within a tier, popular series go first, and a series' episodes in order.
-- While someone streams, only the first tier is picked.
with played as (
	select distinct on (progress.series_id)
		progress.series_id,
		progress.episode,
		progress.watched_at
	from episode_progress progress
	left join playback_preference preference on preference.user_id = progress.user_id
	where progress.watched_at > now() - interval '7 days'
		and coalesce(preference.audio, 'dub') = 'dub'
	order by progress.series_id, progress.watched_at desc
),
listed as (
	select distinct on (state.series_id)
		state.series_id,
		state.status,
		state.status_changed_at
	from series_state state
	where state.status in ('watching', 'plan_to_watch')
	order by state.series_id, state.status = 'watching' desc, state.status_changed_at desc
),
candidate as (
	select
		series.id as series_id,
		dub.episode,
		case
			when played.episode <= dub.episode then 1
			when listed.series_id is not null then 2
			when dub.released_at > now() - interval '30 days' then 3
			else 4
		end as tier,
		played.watched_at,
		listed.status,
		listed.status_changed_at,
		dub.released_at,
		search.popularity
	from episode_dub dub
	join series on series.anilist_id = dub.anilist_id
	join series_episode episode on episode.series_id = series.id and episode.number = dub.episode
	left join played on played.series_id = series.id
	left join listed on listed.series_id = series.id
	left join anime_search search on search.anilist_id = dub.anilist_id
	left join dub_transcription done on done.series_id = series.id and done.episode = dub.episode
	where done.series_id is null
		or (
			done.outcome = 'failed'
			and done.attempted_at < now() - least(power(2, done.failures - 1), 30) * interval '1 day'
		)
)
select
	series_id as "seriesId!",
	episode as "episode!",
	tier = 1 as "played!"
from candidate
where tier = 1 or not cast(:streaming! as boolean)
order by
	tier,
	case when tier = 1 then watched_at end desc nulls last,
	case when tier = 2 then status = 'watching' end desc nulls last,
	case when tier = 2 then status_changed_at end desc nulls last,
	case when tier = 3 then released_at end desc nulls last,
	popularity desc nulls last,
	series_id,
	episode
limit 1;
