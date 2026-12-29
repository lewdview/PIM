-- Friend packs, and the numbers behind the admin's Gen 1 page (2026-12-29).
--
-- A signed-in player can send one free pack a day: https://pim.th3scr1b3.art/gift/CODE. Whoever opens the link
-- gets a Gen 1 wax pack (a Gen 0 Foil Pack until Gen 1 is out).
--
-- What keeps it from being farmed:
--   * both sides need a confirmed email, and a link never works for its sender or the sender's own inbox;
--   * an inbox can open one friend pack every 7 days, whoever sent it (gmail dots and +tags are ignored);
--   * a link opens once and runs out after 14 days.
--
-- Cards are minted by vault-engine (action openGift) through begin/complete_vault_fulfillment, so a pack can't be
-- opened twice or lost halfway. Requires 20261217160000_player_invites.sql. Idempotent.

begin;

create table if not exists public.pack_gifts (
  code text primary key check (code ~ '^[a-z0-9]{12}$'),
  sender_id uuid references auth.users (id) on delete set null,
  sender_key text not null,
  sent_on date not null default (now() at time zone 'utc')::date,
  created_at timestamptz not null default now(),
  opened_by uuid references auth.users (id) on delete set null,
  opened_key text,
  opened_at timestamptz,
  unique (sender_id, sent_on)
);
create index if not exists pack_gifts_opened_key_idx on public.pack_gifts (opened_key, opened_at);
alter table public.pack_gifts enable row level security;
revoke all on public.pack_gifts from public, anon, authenticated;

/** Today's link for this player, made the first time they ask. */
create or replace function public.get_my_gift()
returns jsonb language plpgsql security definer set search_path = public, pg_catalog
as $$
declare v_uid uuid := auth.uid(); v_user record; v_gift public.pack_gifts%rowtype;
begin
  select email, email_confirmed_at, coalesce(is_anonymous, false) as anon into v_user from auth.users where id = v_uid;
  if v_uid is null or v_user.anon or coalesce(v_user.email, '') = '' or v_user.email_confirmed_at is null
     or lower(v_user.email) like '%@%th3vault.art' then
    return jsonb_build_object('success', false, 'error', 'NEEDS_EMAIL');
  end if;
  insert into public.pack_gifts (code, sender_id, sender_key)
    values (substr(md5(gen_random_uuid()::text), 1, 12), v_uid, public.invite_email_key(v_user.email))
    on conflict (sender_id, sent_on) do nothing;
  select * into v_gift from public.pack_gifts where sender_id = v_uid and sent_on = (now() at time zone 'utc')::date;
  return jsonb_build_object('success', true, 'code', v_gift.code, 'opened', v_gift.opened_at is not null,
    'openedEver', (select count(*) from public.pack_gifts where sender_id = v_uid and opened_at is not null));
end $$;

/** Who sent a link and whether it still works, for the page the friend lands on. */
create or replace function public.peek_gift(p_code text)
returns jsonb language sql stable security definer set search_path = public, pg_catalog
as $$
  select coalesce((select jsonb_build_object('found', true,
      'from', coalesce(nullif(btrim(p.display_name), ''), nullif(btrim(p.username), '')),
      'opened', g.opened_at is not null, 'expired', g.opened_at is null and g.created_at < now() - interval '14 days')
    from public.pack_gifts g left join public.profiles p on p.id = g.sender_id
    where g.code = lower(btrim(coalesce(p_code, '')))), jsonb_build_object('found', false));
$$;

/** Hold a gift for the player opening it. Raises with the reason if they can't. Only vault-engine calls this. */
create or replace function public.reserve_gift(p_code text, p_owner uuid)
returns void language plpgsql security definer set search_path = public, pg_catalog
as $$
declare v_user record; v_key text; v_gift public.pack_gifts%rowtype;
begin
  select email, email_confirmed_at, coalesce(is_anonymous, false) as anon into v_user from auth.users where id = p_owner;
  if v_user.anon is distinct from false or coalesce(v_user.email, '') = '' or v_user.email_confirmed_at is null
     or lower(v_user.email) like '%@%th3vault.art' then
    raise exception 'Sign in with your email to open this pack';
  end if;
  v_key := public.invite_email_key(v_user.email);
  -- One at a time per inbox, so two links opened together can't both count as this week's.
  perform pg_advisory_xact_lock(hashtextextended('gift:' || v_key, 0));
  select * into v_gift from public.pack_gifts where code = p_code for update;
  if not found then raise exception 'That link doesn''t match a pack'; end if;
  if v_gift.opened_by = p_owner then return; end if;  -- a retry after a dropped connection
  if v_gift.opened_at is not null then raise exception 'Someone already opened this pack'; end if;
  if v_gift.created_at < now() - interval '14 days' then raise exception 'This link has run out. Ask your friend for a new one'; end if;
  if v_gift.sender_id = p_owner or v_gift.sender_key = v_key then raise exception 'This one is for a friend. Send them the link'; end if;
  if exists (select 1 from public.pack_gifts where opened_key = v_key and opened_at > now() - interval '7 days') then
    raise exception 'You can open one friend pack a week. This link is good for 14 days';
  end if;
  update public.pack_gifts set opened_by = p_owner, opened_key = v_key, opened_at = now() where code = p_code;
end $$;

alter table public.vault_fulfillments drop constraint if exists vault_fulfillments_kind_check;
alter table public.vault_fulfillments add constraint vault_fulfillments_kind_check
  check (kind in ('stripe', 'claw', 'run_reward', 'campaign_reward', 'restitution_reward', 'gift'));

-- Teach the two settlement functions about gifts, leaving everything else in them as deployed.
do $patch$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.begin_vault_fulfillment(text,uuid,text,text,text,jsonb)'::regprocedure);
  if v_def not like '%p_kind = ''gift''%' then
    v_new := replace(v_def, $a$  else raise exception 'Invalid fulfillment kind';$a$,
$b$  elsif p_kind = 'gift' then
    if p_key <> 'gift:' || coalesce(p_details->>'code', '') or p_size <> 'single' or p_category not in ('wax', 'foil') then raise exception 'Invalid gift'; end if;
    perform public.reserve_gift(p_details->>'code', p_owner);
  else raise exception 'Invalid fulfillment kind';$b$);
    if v_new = v_def then raise exception 'begin_vault_fulfillment has changed: add the gift branch by hand'; end if;
    execute v_new;
  end if;
  v_def := pg_get_functiondef('public.complete_vault_fulfillment(text,uuid,jsonb)'::regprocedure);
  if v_def not like '%''restitution_reward'',''gift''%' then
    v_new := replace(v_def, $a$'campaign_reward','restitution_reward')$a$, $b$'campaign_reward','restitution_reward','gift')$b$);
    if v_new = v_def then raise exception 'complete_vault_fulfillment has changed: add gifts by hand'; end if;
    execute v_new;
  end if;
end $patch$;

/** Everything the admin's Gen 1 page shows, in one read. */
create or replace function public.admin_gen1_dashboard()
returns jsonb language sql stable security definer set search_path = public, pg_catalog
as $$
  with days as (select generate_series((now() at time zone 'utc')::date - 13, (now() at time zone 'utc')::date, interval '1 day')::date d)
  select jsonb_build_object(
    'at', now(),
    'sales', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
      select pack_category category, coalesce(pack_size, tier) size, count(*) filter (where status = 'completed') paid,
        count(*) filter (where status = 'pending') pending, coalesce(sum(amount_cents) filter (where status = 'completed'), 0) cents
      from public.stripe_orders group by 1, 2 order by 5 desc, 3 desc) x),
    'clawPaid', (select count(*) from public.claw_purchases),
    -- Paid, but the cards never landed. This should always be empty.
    'stuck', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
      select operation_key, kind, category, size, started_at from public.vault_fulfillments
      where completed_at is null and started_at < now() - interval '10 minutes' order by started_at desc limit 20) x),
    'mythics', (select coalesce(jsonb_agg(jsonb_build_object('cardId', m.card_id, 'opensAt', m.opens_at, 'numbered', m.numbered,
        'dedicated', (select count(*) from public.gen1_dedicated d where d.card_id = m.card_id),
        'counters', (select coalesce(jsonb_object_agg(split_part(s.card_id_rarity, '-', 4), s.supply), '{}') from public.global_supply s
          where s.card_id_rarity like 'mythic-' || m.card_id || '-%')) order by m.opens_at, m.card_id), '[]') from public.gen1_mythics m),
    'gen1Cards', (select count(*) from public.vault_collections where card_id like 'genone-%'),
    'gen1Owners', (select count(distinct owner_id) from public.vault_collections where card_id like 'genone-%'),
    'foils', (select coalesce(jsonb_object_agg(prize, n), '{}') from (select prize, count(*) n from public.wax_foils group by 1) f),
    'gifts', (select jsonb_build_object('sent', count(*), 'opened', count(opened_at)) from public.pack_gifts),
    'invites', (select jsonb_build_object('joined', count(*), 'played', count(inviter_paid_at)) from public.invites),
    'days', (select jsonb_agg(jsonb_build_object('day', d,
        'runs', (select count(*) from public.gameplay_records g where g.timestamp >= d and g.timestamp < d + 1),
        'players', (select count(distinct g.user_id) from public.gameplay_records g where g.timestamp >= d and g.timestamp < d + 1),
        'signups', (select count(*) from auth.users u where u.created_at >= d and u.created_at < d + 1 and not coalesce(u.is_anonymous, false)),
        'claims', (select count(*) from public.vault_collections c where c.source in ('daily_claim', 'weekly_claim') and c.claimed_at >= d and c.claimed_at < d + 1),
        'cents', (select coalesce(sum(amount_cents), 0) from public.stripe_orders o where o.status = 'completed' and o.completed_at >= d and o.completed_at < d + 1)
      ) order by d) from days));
$$;

revoke all on function public.get_my_gift() from public, anon;
grant execute on function public.get_my_gift() to authenticated;
revoke all on function public.peek_gift(text) from public;
grant execute on function public.peek_gift(text) to anon, authenticated;
revoke all on function public.reserve_gift(text, uuid), public.admin_gen1_dashboard() from public, anon, authenticated;
grant execute on function public.admin_gen1_dashboard() to service_role;

commit;
