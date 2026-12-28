-- Let runs on TimeZone Kisses' Deluxe chart submit scores.
--
-- request_run_token and submit_score only accept song ids listed in
-- public.song_max_scores. The standard id has been there since
-- 20261109090000_audius_beyond_365_scores.sql. Same rule as every other Deluxe
-- chart: 2.5x the standard cap (20261024120000_deluxe_song_max_scores.sql).

begin;

insert into public.song_max_scores (song_id, max_score, computed_from)
select song_id || '_deluxe', least(2147483647, ceil(max_score * 2.5))::integer, 'deluxe-2.5x'
from public.song_max_scores
where song_id = 'audius-timezone-kisses'
on conflict (song_id) do update
  set max_score = excluded.max_score, computed_from = excluded.computed_from, updated_at = now();

commit;
