-- Player invites that pay out in bonus claw pulls (2026-12-17).
--
-- Every signed-in player has one invite link: https://pim.th3scr1b3.art/claw?invite=CODE
--   * The friend gets 1 pull when they join with a confirmed email.
--   * The inviter gets 1 pull once that friend clears a song, for up to 10 friends.
-- To change the amounts, edit invite_rules() and run it again.
--
-- What keeps this from being farmed:
--   * the friend needs a real confirmed email, first confirmed in the last 7 days
--     (guest, passkey-only and wallet accounts don't count);
--   * one invite per inbox, ever: gmail dots and +tags are ignored, and the record
--     outlives a deleted account;
--   * the inviter is paid on a medal in gameplay_records, which clients can't insert into.
--
-- Functions (authenticated)
--   claim_invite(code)   friend side. Safe to call again.
--   get_my_invite()      inviter side: code and totals. Also pays any invites now due.
--
-- Requires 20261104090000_claw_pulls.sql. Apply via the Supabase SQL editor. Idempotent.

begin;

create table if not exists public.invite_codes (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique check (code = lower(code)),
  paid_count integer not null default 0 check (paid_count >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  inviter_id uuid references auth.users (id) on delete set null,
  invitee_id uuid unique references auth.users (id) on delete set null,
  invitee_key text not null unique,   -- md5 of the normalized email
  joined_at timestamptz not null default now(),
  inviter_paid_at timestamptz
);
create index if not exists invites_inviter_idx on public.invites (inviter_id);

-- No policies: players only reach these through the functions below.
alter table public.invite_codes enable row level security;
alter table public.invites enable row level security;
revoke all on public.invite_codes, public.invites from public, anon, authenticated;

create or replace function public.invite_rules(
  out friend_pulls integer, out inviter_pulls integer, out max_paid integer
)
language sql immutable set search_path = pg_catalog
as $$ select 1, 1, 10 $$;

create or replace function public.invite_email_key(p_email text)
returns text
language sql immutable set search_path = pg_catalog
as $$
  select md5(case when d in ('gmail.com', 'googlemail.com')
                  then replace(l, '.', '') || '@gmail.com' else l || '@' || d end)
  from (select split_part(split_part(lower(btrim(p_email)), '@', 1), '+', 1) l,
               split_part(lower(btrim(p_email)), '@', 2) d) s;
$$;

create or replace function public.claim_invite(p_code text)
returns jsonb
language plpgsql security definer set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
  v_user record;
  v_inviter uuid;
  v_key text;
  v_pulls integer := (select friend_pulls from public.invite_rules());
  v_credits integer;
begin
  if v_uid is null then return jsonb_build_object('success', false, 'error', 'NOT_SIGNED_IN'); end if;

  select email, email_confirmed_at, coalesce(is_anonymous, false) as anon
    into v_user from auth.users where id = v_uid;
  if v_user.anon or coalesce(v_user.email, '') = '' or v_user.email_confirmed_at is null
     or lower(v_user.email) like '%@%th3vault.art' then
    return jsonb_build_object('success', false, 'error', 'NEEDS_EMAIL');
  end if;

  select owner_id into v_inviter from public.invite_codes where code = lower(btrim(coalesce(p_code, '')));
  if v_inviter is null then return jsonb_build_object('success', false, 'error', 'INVALID_INVITE'); end if;

  v_key := public.invite_email_key(v_user.email);
  if v_inviter = v_uid
     or v_key = (select public.invite_email_key(email) from auth.users where id = v_inviter) then
    return jsonb_build_object('success', false, 'error', 'OWN_INVITE');
  end if;
  if exists (select 1 from public.invites where invitee_id = v_uid or invitee_key = v_key) then
    return jsonb_build_object('success', false, 'error', 'ALREADY_INVITED');
  end if;
  if v_user.email_confirmed_at < now() - interval '7 days' then
    return jsonb_build_object('success', false, 'error', 'NOT_NEW');
  end if;

  begin
    insert into public.invites (inviter_id, invitee_id, invitee_key) values (v_inviter, v_uid, v_key);
  exception when unique_violation then
    return jsonb_build_object('success', false, 'error', 'ALREADY_INVITED');
  end;

  insert into public.claw_credits (owner_id, credits) values (v_uid, v_pulls)
  on conflict (owner_id) do update
    set credits = public.claw_credits.credits + excluded.credits, updated_at = now()
  returning credits into v_credits;

  return jsonb_build_object('success', true, 'pulls', v_pulls, 'credits', v_credits);
end;
$$;

create or replace function public.get_my_invite()
returns jsonb
language plpgsql security definer set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
  v_rules record;
  v_row public.invite_codes%rowtype;
  v_due integer := 0;
begin
  if v_uid is null or exists (select 1 from auth.users where id = v_uid and coalesce(is_anonymous, false)) then
    return jsonb_build_object('success', false, 'error', 'NOT_SIGNED_IN');
  end if;
  select * into v_rules from public.invite_rules();

  insert into public.invite_codes (owner_id, code)
  values (v_uid, substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
  on conflict (owner_id) do nothing;
  -- The lock keeps two open tabs from paying the same invites twice.
  select * into v_row from public.invite_codes where owner_id = v_uid for update;

  if v_row.paid_count < v_rules.max_paid then
    with due as (
      select i.id from public.invites i
      where i.inviter_id = v_uid and i.inviter_paid_at is null
        and exists (select 1 from public.gameplay_records g where g.user_id = i.invitee_id
                    and g.medal in ('BRONZE', 'SILVER', 'GOLD', 'PLATINUM'))
      order by i.joined_at limit v_rules.max_paid - v_row.paid_count
    ), paid as (
      update public.invites set inviter_paid_at = now() where id in (select id from due) returning 1
    )
    select count(*) into v_due from paid;

    if v_due > 0 then
      update public.invite_codes set paid_count = paid_count + v_due where owner_id = v_uid;
      insert into public.claw_credits (owner_id, credits) values (v_uid, v_due * v_rules.inviter_pulls)
      on conflict (owner_id) do update
        set credits = public.claw_credits.credits + excluded.credits, updated_at = now();
    end if;
  end if;

  return jsonb_build_object(
    'success', true, 'code', v_row.code,
    'joined', (select count(*) from public.invites where inviter_id = v_uid),
    'paid', v_row.paid_count + v_due, 'maxPaid', v_rules.max_paid,
    'newPulls', v_due * v_rules.inviter_pulls);
end;
$$;

revoke all on function public.invite_rules() from public, anon, authenticated;
revoke all on function public.invite_email_key(text) from public, anon, authenticated;
revoke all on function public.claim_invite(text) from public, anon;
grant execute on function public.claim_invite(text) to authenticated;
revoke all on function public.get_my_invite() from public, anon;
grant execute on function public.get_my_invite() to authenticated;

commit;
