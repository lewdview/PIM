-- Gen 1 Mythics: which songs have one, and when each opens. Adding a Mythic is one row here plus its art.
--
-- Every Mythic comes in five numbered finishes, and the finish says where it was found. All five share the
-- song's 'mythic' rarity, so the copy number tells them apart, the way it picks a Legendary's piece:
--   daily 1-50, free pack 51-75, wax reflector 76-85, hobby gold 86-90, one take 91.
-- Dedicated cards are the exception: not numbered or limited, earned with a full combo, 1001 and up in the
-- order they were earned. Keep the ranges in step with MYTHIC_FINISHES in vault-engine/gameLogic.ts and
-- src/lib/gen1Mythics.ts.
--
-- Counters start where their range starts, so increment_supply hands out the right numbers by itself. Their
-- keys start with 'mythic-', which keeps them out of every count of a card's regular copies.

begin;

create table if not exists public.gen1_mythics (
  card_id text primary key check (card_id ~ '^genone-[0-9]{1,3}$'),
  opens_at timestamptz not null,
  numbered boolean not null default true,      -- false: only the Dedicated card exists, never in a pack
  song_id text,                                -- the level that earns the Dedicated card; null for none
  notes integer check (notes > 0),             -- notes in that song's standard chart, the least a full combo can be
  check ((song_id is null) = (notes is null)),
  check (numbered or song_id is not null)
);
alter table public.gen1_mythics enable row level security;
revoke all on public.gen1_mythics from public, anon, authenticated;
grant select on public.gen1_mythics to anon, authenticated;
-- Players can only see the ones that are out.
drop policy if exists gen1_mythics_open on public.gen1_mythics;
create policy gen1_mythics_open on public.gen1_mythics for select to anon, authenticated using (opens_at <= now());

create or replace function public.gen1_mythic_counters()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if new.numbered then
    insert into public.global_supply (card_id_rarity, supply)
    select 'mythic-' || new.card_id || '-' || f.finish, f.base
      from (values ('daily', 0), ('free', 50), ('wax', 75), ('gold', 85), ('one_take', 90)) f(finish, base)
    on conflict (card_id_rarity) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.gen1_mythic_counters() from public, anon, authenticated;
drop trigger if exists gen1_mythic_counters on public.gen1_mythics;
create trigger gen1_mythic_counters after insert or update on public.gen1_mythics
  for each row execute function public.gen1_mythic_counters();

-- One Dedicated card per player per song, for good: burning it doesn't earn another.
create table if not exists public.gen1_dedicated (
  owner_id uuid not null references auth.users (id) on delete cascade,
  card_id text not null references public.gen1_mythics (card_id),
  place integer not null,
  earned_at timestamptz not null default now(),
  primary key (owner_id, card_id),
  unique (card_id, place)
);
alter table public.gen1_dedicated enable row level security;
revoke all on public.gen1_dedicated from public, anon, authenticated;

/* A full combo on the song (every note hit, at any accuracy), Standard or Deluxe, earns its Dedicated card. The proof is the run's own row in
   gameplay_records, which only submit_score can write. */
create or replace function public.claim_dedicated_mythic(p_song_id text)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_owner uuid := auth.uid(); v_song text; v_m public.gen1_mythics%rowtype; v_place integer; v_id uuid;
begin
  if v_owner is null then raise exception 'Not signed in'; end if;
  v_song := regexp_replace(public.normalize_song_id(p_song_id), '_deluxe$', '');
  select * into v_m from public.gen1_mythics where song_id = v_song and opens_at <= now();
  if not found then return jsonb_build_object('success', false, 'error', 'NO_DEDICATED_CARD'); end if;

  -- One at a time per song, so places have no gaps and no ties.
  perform pg_advisory_xact_lock(hashtextextended('dedicated:' || v_m.card_id, 0));
  select place into v_place from public.gen1_dedicated where owner_id = v_owner and card_id = v_m.card_id;
  if found then
    return jsonb_build_object('success', true, 'alreadyOwned', true, 'cardId', v_m.card_id, 'place', v_place);
  end if;

  if not exists (
    select 1 from public.gameplay_records r
    where r.user_id = v_owner and r.song_id in (v_song, v_song || '_deluxe')
      and r.max_combo >= v_m.notes and r.accuracy >= 50 and r.medal <> 'NONE' and r."timestamp" >= v_m.opens_at
  ) then
    return jsonb_build_object('success', false, 'error', 'NO_FULL_COMBO');
  end if;

  select coalesce(max(place), 0) + 1 into v_place from public.gen1_dedicated where card_id = v_m.card_id;
  insert into public.gen1_dedicated (owner_id, card_id, place) values (v_owner, v_m.card_id, v_place);
  insert into public.vault_collections (owner_id, card_id, rarity, source, is_echo, echo_generation, edition, max_supply, claimed_at)
    values (v_owner, v_m.card_id, 'mythic', 'dedicated', false, 0, 1000 + v_place, null, now())
    returning id into v_id;
  return jsonb_build_object('success', true, 'cardId', v_m.card_id, 'place', v_place, 'collectionId', v_id);
end $$;
revoke all on function public.claim_dedicated_mythic(text) from public, anon;
grant execute on function public.claim_dedicated_mythic(text) to authenticated;

-- Foil sticks can now hide a One Take, the only copy of its finish. 1 in 100 while any are left; after that
-- the same roll pays sparks. Everything else is as in 20261227180000_wax_foil_sticks.sql.
-- Keep the odds in step with FOIL_PRIZES in src/lib/waxFoils.ts.
alter table public.wax_foils drop constraint if exists wax_foils_prize_check;
alter table public.wax_foils add constraint wax_foils_prize_check
  check (prize in ('sparks', 'claw', 'level_up', 'pick_day', 'one_take'));

create or replace function public.open_wax_foils()
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_owner uuid := auth.uid(); v_card record; v_roll double precision; v_prize text; v_sparks integer; v_out jsonb;
  v_mythic text; v_number integer;
begin
  if v_owner is null then raise exception 'Not signed in'; end if;
  -- One at a time per player, so two open tabs can't pay the same foil twice.
  perform 1 from public.profiles where id = v_owner for update;
  if not found then raise exception 'Profile not found'; end if;

  for v_card in
    select c.id from public.vault_collections c
      where c.owner_id = v_owner and c.source = 'pack_wax' and c.rarity = 'legendary'
        and c.card_id like 'genone-%' and c.card_id !~ '^genone-8[0-9][0-9]$'
        and not exists (select 1 from public.wax_foils f where f.card_id = c.id)
  loop
    v_roll := random() * 100;
    v_prize := case when v_roll < 45 then 'sparks' when v_roll < 75 then 'claw' when v_roll < 90 then 'level_up' else 'pick_day' end;
    if v_roll < 1 then
      select m.card_id into v_mythic from public.gen1_mythics m
        join public.global_supply s on s.card_id_rarity = 'mythic-' || m.card_id || '-one_take' and s.supply < 91
        where m.numbered and m.opens_at <= now() order by random() limit 1;
      if found then
        v_number := public.increment_supply('mythic-' || v_mythic || '-one_take', 91);
        if v_number = 91 then
          insert into public.vault_collections (owner_id, card_id, rarity, source, is_echo, echo_generation, edition, max_supply, claimed_at)
            values (v_owner, v_mythic, 'mythic', 'wax_foil', false, 0, 91, 91, now());
          v_prize := 'one_take';
        end if;
      end if;
    end if;
    insert into public.wax_foils (card_id, owner_id, prize) values (v_card.id, v_owner, v_prize) on conflict do nothing;
    if not found then continue; end if;
    if v_prize = 'claw' then
      insert into public.claw_credits (owner_id, credits) values (v_owner, 1)
        on conflict (owner_id) do update set credits = public.claw_credits.credits + 1, updated_at = now();
    elsif v_prize <> 'one_take' then
      -- A level up costs 150 sparks and a card from the day you pick costs 275, so those prizes pay exactly that.
      v_sparks := case v_prize when 'sparks' then 100 when 'level_up' then 150 else 275 end;
      perform set_config('app.allow_token_update', 'true', true);
      update public.profiles set tokens = coalesce(tokens, 0) + v_sparks,
        tokens_earned_total = coalesce(tokens_earned_total, 0) + v_sparks where id = v_owner;
    end if;
  end loop;

  select coalesce(jsonb_object_agg(f.card_id, f.prize), '{}'::jsonb) into v_out from public.wax_foils f where f.owner_id = v_owner;
  return v_out;
end $$;
revoke all on function public.open_wax_foils() from public, anon;
grant execute on function public.open_wax_foils() to authenticated;

-- Launch night, Thursday Dec 31 at 5 PM in Tucson. Without You is Dedicated only.
insert into public.gen1_mythics (card_id, opens_at, numbered, song_id, notes) values
  ('genone-901', '2027-01-01T00:00:00Z', true,  'audius-timezone-kisses', 280),
  ('genone-205', '2027-01-01T00:00:00Z', true,  null, null),
  ('genone-9',   '2027-01-01T00:00:00Z', false, 'day-009', 303)
on conflict (card_id) do nothing;

commit;
