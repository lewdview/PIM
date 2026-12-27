-- Foil sticks: a Legendary from a Gen 1 wax pack comes with a foil you rub for a prize, and every one wins.
-- The prize is rolled and paid here, once per card, as soon as the pack is opened. Rubbing only shows it, so
-- closing the page loses nothing. A Box Topper (genone-801 to 853) doesn't carry a foil.
-- Keep the odds in step with FOIL_PRIZES in src/lib/waxFoils.ts, which the shop shows.
create table if not exists public.wax_foils (
  card_id uuid primary key,               -- the vault_collections row that held the foil
  owner_id uuid not null references auth.users (id) on delete cascade,
  prize text not null check (prize in ('sparks', 'claw', 'level_up', 'pick_day')),
  created_at timestamptz not null default now()
);
alter table public.wax_foils enable row level security;
revoke all on public.wax_foils from public, anon, authenticated;

create or replace function public.open_wax_foils()
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_owner uuid := auth.uid(); v_card record; v_roll double precision; v_prize text; v_sparks integer; v_out jsonb;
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
    insert into public.wax_foils (card_id, owner_id, prize) values (v_card.id, v_owner, v_prize) on conflict do nothing;
    if not found then continue; end if;
    if v_prize = 'claw' then
      insert into public.claw_credits (owner_id, credits) values (v_owner, 1)
        on conflict (owner_id) do update set credits = public.claw_credits.credits + 1, updated_at = now();
    else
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
