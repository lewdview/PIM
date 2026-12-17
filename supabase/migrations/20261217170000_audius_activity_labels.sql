-- Audius runs in the live feed and the play log.
--
-- Audius track ids often end in digits ("aud-ZRRBr6"). Clients used to read
-- those digits as a 365 day, so runs were counted and shown as the wrong song.
--
--   1. song_id_day()            one rule for which day a song id names
--   2. play_events trigger      enforces it on every write, old clients included
--   3. get_recent_activity()    names Audius songs from our own tables
--   4. repair_play_event_days() cleanup for rows already saved; previews by default
--
-- This migration changes no existing rows. To clean up, from the SQL editor:
--   select * from public.repair_play_event_days();      -- preview
--   select * from public.repair_play_event_days(true);  -- apply

begin;

-- 1. Same rule as src/lib/songId.ts.
create or replace function public.song_id_day(p_song_id text)
returns integer
language sql
immutable
set search_path = pg_catalog
as $$
  select case when d between 1 and 366 then d end
  from (select (regexp_match(trim(p_song_id), '^(?:day|card)[-_]0*([0-9]{1,3})(?:_deluxe)?$', 'i'))[1]::integer as d) x;
$$;

-- The day a play should carry. Ids we don't recognise keep what the site sent.
create or replace function public.play_event_day(p_release_id text, p_day integer)
returns integer
language sql
immutable
set search_path = public, pg_catalog
as $$
  select case
    when p_release_id ~* '^aud(ius)?-' then null
    else coalesce(public.song_id_day(p_release_id), p_day)
  end;
$$;

-- 2. Guard every write.
create or replace function public.play_events_set_day()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  new.day := public.play_event_day(new.release_id, new.day);
  return new;
end;
$$;

drop trigger if exists play_events_set_day on public.play_events;
create trigger play_events_set_day
  before insert or update of day, release_id on public.play_events
  for each row execute function public.play_events_set_day();

-- 3. Live feed. Title, artist and cover come from our tables and never from the
-- event: anyone can send telemetry, and this feed is shown to everyone.
create or replace function public.get_recent_activity(p_types text[], p_limit integer default 20)
returns table(id uuid, event_type text, payload jsonb, created_at timestamptz, user_id uuid)
language sql
stable security definer
set search_path = public, pg_catalog
as $$
  with recent as (
    select t.id, t.event_type, coalesce(t.payload, '{}'::jsonb) as payload, t.created_at, t.user_id,
           case when t.event_type = 'game_end' then t.payload ->> 'songId' end as song_id
    from public.telemetry_events t
    where t.event_type = any (p_types[1:30])
    order by t.created_at desc
    limit least(greatest(p_limit, 1), 50)
  )
  select r.id, r.event_type,
         coalesce((
           select jsonb_object_agg(k, v)
           from jsonb_each(r.payload) as e(k, v)
           where k = any (array['songId', 'score', 'accuracy', 'completed', 'medal', 'tokensEarned',
                                'rarity', 'packType', 'count', 'day', 'cardId', 'rewardType',
                                'to', 'from'])
         ), '{}'::jsonb)
         || coalesce(contest.info, beyond.info, '{}'::jsonb),
         r.created_at, r.user_id
  from recent r
  left join lateral (
    select jsonb_strip_nulls(jsonb_build_object(
             'title',  x ->> 'title',
             'artist', x ->> 'artist',
             'cover',  coalesce((select a.cover_url from public.audius_contest_art a
                                 where a.song_id = r.song_id limit 1), x ->> 'artwork'))) as info
    from public.audius_weekly_contests w
    cross join lateral jsonb_array_elements(w.tracks) as x
    where r.song_id like 'aud-%'
      and x ->> 'id' = regexp_replace(substr(r.song_id, 5), '_deluxe$', '')
    order by w.week_start desc
    limit 1
  ) contest on true
  left join lateral (
    select jsonb_build_object('title', initcap(replace(substr(s.song_id, 8), '-', ' '))) as info
    from public.song_max_scores s
    where r.song_id like 'audius-%' and s.song_id = r.song_id
    limit 1
  ) beyond on true
  order by r.created_at desc;
$$;

-- 4. Cleanup, with a record of every day it changes.
create table if not exists public.play_event_day_repairs (
  play_event_id bigint not null,
  release_id    text not null,
  old_day       integer,
  new_day       integer,
  repaired_at   timestamptz not null default now()
);
alter table public.play_event_day_repairs enable row level security;
revoke all on public.play_event_day_repairs from public, anon, authenticated;

create or replace function public.repair_play_event_days(p_apply boolean default false)
returns table(problem text, rows_found bigint, rows_fixed bigint)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if p_apply then
    return query
    with bad as (
      select e.id, e.release_id, e.day as old_day, public.play_event_day(e.release_id, e.day) as new_day
      from public.play_events e
      where e.day is distinct from public.play_event_day(e.release_id, e.day)
      for update
    ), logged as (
      insert into public.play_event_day_repairs (play_event_id, release_id, old_day, new_day)
      select b.id, b.release_id, b.old_day, b.new_day from bad b
    ), fixed as (
      update public.play_events e set day = b.new_day from bad b where e.id = b.id
      returning b.new_day
    )
    select case when f.new_day is null then 'Audius song saved under a 365 day' else '365 song with a missing or wrong day' end,
           count(*), count(*)
    from fixed f group by 1;
  else
    return query
    select case when public.play_event_day(e.release_id, e.day) is null
                then 'Audius song saved under a 365 day' else '365 song with a missing or wrong day' end,
           count(*), 0::bigint
    from public.play_events e
    where e.day is distinct from public.play_event_day(e.release_id, e.day)
    group by 1;
  end if;
end;
$$;
revoke all on function public.repair_play_event_days(boolean) from public, anon, authenticated;
grant execute on function public.repair_play_event_days(boolean) to service_role;

commit;
