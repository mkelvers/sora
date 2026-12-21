/** Types generated for queries found in "src/playback/subtitles/sql/backlog.sql" */
import { PreparedQuery } from '@pgtyped/runtime';

/** 'NextTranscription' parameters type */
export type INextTranscriptionParams = void;

/** 'NextTranscription' return type */
export interface INextTranscriptionResult {
  episode: number;
  seriesId: string;
}

/** 'NextTranscription' query type */
export interface INextTranscriptionQuery {
  params: INextTranscriptionParams;
  result: INextTranscriptionResult;
}

const nextTranscriptionIR: any = {"usedParamSet":{},"params":[],"statement":"-- The dub episode to listen to next, of those due: never listened to, or\n-- failed long enough ago to try again, a day after the first failure and\n-- twice as long after each one in a row after that, up to a month. One that\n-- was heard, whether its speech matched or not, is not picked again until\n-- playback finds the episode's encodes changed; see `backlog.forget`.\n--\n-- In order:\n-- 1. Series a profile that plays dubs played in the last week, the most\n--    recently played series first: the episodes after the one it played last,\n--    which it is likely to watch next, then that one.\n-- 2. Series on a profile's watchlist as watching or planned, watching first,\n--    then the latest added, each from its first episode.\n-- 3. Dubs released in the last month, newest first.\n-- 4. Every other dub, the most popular anime first.\n-- Within a tier, popular series go first, and a series' episodes in order.\nwith played as (\n\tselect distinct on (progress.series_id)\n\t\tprogress.series_id,\n\t\tprogress.episode,\n\t\tprogress.watched_at\n\tfrom episode_progress progress\n\tleft join playback_preference preference on preference.user_id = progress.user_id\n\twhere progress.watched_at > now() - interval '7 days'\n\t\tand coalesce(preference.audio, 'dub') = 'dub'\n\torder by progress.series_id, progress.watched_at desc\n),\nlisted as (\n\tselect distinct on (state.series_id)\n\t\tstate.series_id,\n\t\tstate.status,\n\t\tstate.status_changed_at\n\tfrom series_state state\n\twhere state.status in ('watching', 'plan_to_watch')\n\torder by state.series_id, state.status = 'watching' desc, state.status_changed_at desc\n),\ncandidate as (\n\tselect\n\t\tseries.id as series_id,\n\t\tdub.episode,\n\t\tcase\n\t\t\twhen played.episode <= dub.episode then 1\n\t\t\twhen listed.series_id is not null then 2\n\t\t\twhen dub.released_at > now() - interval '30 days' then 3\n\t\t\telse 4\n\t\tend as tier,\n\t\tplayed.watched_at,\n\t\tplayed.episode as played_episode,\n\t\tlisted.status,\n\t\tlisted.status_changed_at,\n\t\tdub.released_at,\n\t\tsearch.popularity\n\tfrom episode_dub dub\n\tjoin series on series.anilist_id = dub.anilist_id\n\tjoin series_episode episode on episode.series_id = series.id and episode.number = dub.episode\n\tleft join played on played.series_id = series.id\n\tleft join listed on listed.series_id = series.id\n\tleft join anime_search search on search.anilist_id = dub.anilist_id\n\tleft join dub_transcription done on done.series_id = series.id and done.episode = dub.episode\n\twhere done.series_id is null\n\t\tor (\n\t\t\tdone.outcome = 'failed'\n\t\t\tand done.attempted_at < now() - least(power(2, done.failures - 1), 30) * interval '1 day'\n\t\t)\n)\nselect\n\tseries_id as \"seriesId!\",\n\tepisode as \"episode!\"\nfrom candidate\norder by\n\ttier,\n\tcase when tier = 1 then watched_at end desc nulls last,\n\tcase when tier = 1 then episode = played_episode end,\n\tcase when tier = 2 then status = 'watching' end desc nulls last,\n\tcase when tier = 2 then status_changed_at end desc nulls last,\n\tcase when tier = 3 then released_at end desc nulls last,\n\tpopularity desc nulls last,\n\tseries_id,\n\tepisode\nlimit 1"};

/**
 * Query generated from SQL:
 * ```
 * -- The dub episode to listen to next, of those due: never listened to, or
 * -- failed long enough ago to try again, a day after the first failure and
 * -- twice as long after each one in a row after that, up to a month. One that
 * -- was heard, whether its speech matched or not, is not picked again until
 * -- playback finds the episode's encodes changed; see `backlog.forget`.
 * --
 * -- In order:
 * -- 1. Series a profile that plays dubs played in the last week, the most
 * --    recently played series first: the episodes after the one it played last,
 * --    which it is likely to watch next, then that one.
 * -- 2. Series on a profile's watchlist as watching or planned, watching first,
 * --    then the latest added, each from its first episode.
 * -- 3. Dubs released in the last month, newest first.
 * -- 4. Every other dub, the most popular anime first.
 * -- Within a tier, popular series go first, and a series' episodes in order.
 * with played as (
 * 	select distinct on (progress.series_id)
 * 		progress.series_id,
 * 		progress.episode,
 * 		progress.watched_at
 * 	from episode_progress progress
 * 	left join playback_preference preference on preference.user_id = progress.user_id
 * 	where progress.watched_at > now() - interval '7 days'
 * 		and coalesce(preference.audio, 'dub') = 'dub'
 * 	order by progress.series_id, progress.watched_at desc
 * ),
 * listed as (
 * 	select distinct on (state.series_id)
 * 		state.series_id,
 * 		state.status,
 * 		state.status_changed_at
 * 	from series_state state
 * 	where state.status in ('watching', 'plan_to_watch')
 * 	order by state.series_id, state.status = 'watching' desc, state.status_changed_at desc
 * ),
 * candidate as (
 * 	select
 * 		series.id as series_id,
 * 		dub.episode,
 * 		case
 * 			when played.episode <= dub.episode then 1
 * 			when listed.series_id is not null then 2
 * 			when dub.released_at > now() - interval '30 days' then 3
 * 			else 4
 * 		end as tier,
 * 		played.watched_at,
 * 		played.episode as played_episode,
 * 		listed.status,
 * 		listed.status_changed_at,
 * 		dub.released_at,
 * 		search.popularity
 * 	from episode_dub dub
 * 	join series on series.anilist_id = dub.anilist_id
 * 	join series_episode episode on episode.series_id = series.id and episode.number = dub.episode
 * 	left join played on played.series_id = series.id
 * 	left join listed on listed.series_id = series.id
 * 	left join anime_search search on search.anilist_id = dub.anilist_id
 * 	left join dub_transcription done on done.series_id = series.id and done.episode = dub.episode
 * 	where done.series_id is null
 * 		or (
 * 			done.outcome = 'failed'
 * 			and done.attempted_at < now() - least(power(2, done.failures - 1), 30) * interval '1 day'
 * 		)
 * )
 * select
 * 	series_id as "seriesId!",
 * 	episode as "episode!"
 * from candidate
 * order by
 * 	tier,
 * 	case when tier = 1 then watched_at end desc nulls last,
 * 	case when tier = 1 then episode = played_episode end,
 * 	case when tier = 2 then status = 'watching' end desc nulls last,
 * 	case when tier = 2 then status_changed_at end desc nulls last,
 * 	case when tier = 3 then released_at end desc nulls last,
 * 	popularity desc nulls last,
 * 	series_id,
 * 	episode
 * limit 1
 * ```
 */
export const nextTranscription = new PreparedQuery<INextTranscriptionParams,INextTranscriptionResult>(nextTranscriptionIR);


