-- Shards (2026-12-30). Every card a player pulls drops its shards on ONE random song they don't own yet:
-- common 2, uncommon 3, rare 5, legendary and mythic 10. The tenth shard completes that song's Shard card and
-- hands it over, so the song is theirs to play. Half the time shards land on a song that already has some.
-- Shard cards are only ever earned (source 'shards'). They have their own numbers, first to finish a song is No. 1,
-- and take nothing from the print runs. vault-engine refuses to burn, fuse or upgrade them.
-- Shards used to go to the pulled card's own song, and browsers wrote them, so the old numbers mean nothing:
-- song_shards starts empty, and user_fragments is left as it was but no longer read. Idempotent.

begin;

create table if not exists public.song_shards (
  user_id uuid not null references auth.users(id) on delete cascade,
  day integer not null check (day between 1 and 365),
  amount integer not null check (amount between 1 and 9), -- the tenth turns into the card
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.song_shards enable row level security;
revoke all on public.song_shards from anon, authenticated;
grant select on public.song_shards to authenticated;
drop policy if exists song_shards_read_own on public.song_shards;
create policy song_shards_read_own on public.song_shards for select to authenticated using (user_id = (select auth.uid()));

-- What this card dropped: {"day": 212, "added": 3, "total": 8}, plus "card" (the finished card) when total is 10.
alter table public.vault_collections add column if not exists shards jsonb;

create or replace function public.drop_song_shards() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_catalog' as $function$
declare
  v_gain integer; v_day integer; v_old integer; v_total integer; v_last integer; v_own integer;
  v_done public.vault_collections%rowtype;
begin
  -- Echoes and fused cards aren't new pulls, and a finished card doesn't start another. A card put back after a
  -- failed fusion already dropped its shards.
  if new.owner_id is null or new.shards is not null or coalesce(new.is_echo, false)
    or new.source in ('fusion', 'shards') then return new; end if;
  -- One card at a time per player, so two packs at once can't overwrite each other.
  perform pg_advisory_xact_lock(hashtextextended('shards:' || new.owner_id, 0));
  v_gain := case new.rarity when 'uncommon' then 3 when 'rare' then 5 when 'legendary' then 10 when 'mythic' then 10 else 2 end;

  -- Shards saved up for a song move on when its card is pulled.
  v_own := substring(new.card_id from '^(?:card|bombshell|genone|day)-0*([0-9]+)$')::integer;
  delete from public.song_shards where user_id = new.owner_id and day = v_own returning amount into v_old;
  v_gain := least(10, v_gain + coalesce(v_old, 0));

  v_last := least(365, greatest(1, (now() at time zone 'utc')::date - date '2025-12-31'));
  select d.day, coalesce(s.amount, 0) into v_day, v_old
    from generate_series(1, v_last) as d(day)
    left join public.song_shards s on s.user_id = new.owner_id and s.day = d.day
    cross join (select random() < 0.5 as keep_going) as roll
    where d.day is distinct from v_own
      and not exists (select 1 from public.vault_collections c where c.owner_id = new.owner_id
        and c.card_id in ('card-' || d.day, 'bombshell-' || d.day, 'genone-' || d.day, 'day-' || lpad(d.day::text, 3, '0')))
    order by (roll.keep_going and s.amount is not null) desc, random() limit 1;
  if v_day is null then return new; end if; -- Every song is theirs already.
  v_total := least(10, v_old + v_gain);

  if v_total < 10 then
    insert into public.song_shards (user_id, day, amount) values (new.owner_id, v_day, v_total)
      on conflict (user_id, day) do update set amount = excluded.amount, updated_at = now();
    new.shards := jsonb_build_object('day', v_day, 'added', v_total - v_old, 'total', v_total);
    return new;
  end if;

  insert into public.vault_collections (owner_id, card_id, rarity, source, is_echo, echo_generation, edition, claimed_at)
    values (new.owner_id, 'card-' || v_day, 'common', 'shards', false, 0, public.increment_supply('shard-' || v_day, 2147483647), now())
    returning * into v_done;
  delete from public.song_shards where user_id = new.owner_id and day = v_day;
  new.shards := jsonb_build_object('day', v_day, 'added', v_total - v_old, 'total', 10, 'card', to_jsonb(v_done) - 'owner_id' - 'shards');
  return new;
end $function$;
revoke all on function public.drop_song_shards() from public, anon, authenticated;

drop trigger if exists drop_song_shards on public.vault_collections;
create trigger drop_song_shards before insert on public.vault_collections for each row execute function public.drop_song_shards();

-- Ten shards are a card now, so score rewards only need the card. Browser-written shards no longer count.
do $patch$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.begin_vault_fulfillment(text,uuid,text,text,text,jsonb)'::regprocedure);
  if v_def like '%user_fragments%' then
    v_new := regexp_replace(v_def, '\s+and not exists\(select 1 from public\.user_fragments where user_id=p_owner and amount >= 10\s+and fragment_id in \([^;]*?\)\) then', ' then');
    v_new := replace(v_new, 'Song ownership or Award Play unlock required', 'You need this song''''s card');
    if v_new like '%user_fragments%' then raise exception 'begin_vault_fulfillment has changed: remove user_fragments by hand'; end if;
    execute v_new;
  end if;
end $patch$;

-- A guest who signs up keeps their shards: the higher count of the two.
create or replace function public.merge_song_shards(p_guest uuid, p_user uuid) returns void
language sql security definer set search_path to 'public', 'pg_catalog' as $function$
  insert into public.song_shards (user_id, day, amount) select p_user, day, amount from public.song_shards where user_id = p_guest
    on conflict (user_id, day) do update set amount = greatest(song_shards.amount, excluded.amount), updated_at = now();
$function$;
revoke all on function public.merge_song_shards(uuid, uuid) from public, anon, authenticated;
grant execute on function public.merge_song_shards(uuid, uuid) to service_role;

commit;
