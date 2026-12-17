-- Run on a scratch database, never production:
--   createdb t && psql -d t -v ON_ERROR_STOP=1 -f supabase/tests/player_invites.sql
\set QUIET on
do $$ begin create role anon; create role authenticated; create role service_role; exception when duplicate_object then null; end $$;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean default false);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create function public.is_admin() returns boolean language sql stable as $$ select false $$;
create table public.gameplay_records (user_id uuid, medal text);
\ir ../migrations/20261104090000_claw_pulls.sql
\ir ../migrations/20261217160000_player_invites.sql
\ir ../migrations/20261217160000_player_invites.sql

create function pg_temp.u(n int) returns uuid language sql as $$ select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.act(n int) returns void language sql as $$ select set_config('t.uid', pg_temp.u(n)::text, false) $$;
create function pg_temp.credits(n int) returns int language sql as $$ select coalesce((select credits from public.claw_credits where owner_id = pg_temp.u(n)), 0) $$;
insert into auth.users select pg_temp.u(n), 'friend' || n || '@x.com', now() from generate_series(2, 20) n;
insert into auth.users values
  (pg_temp.u(1), 'in.viter@gmail.com', now() - interval '1 year', false),
  (pg_temp.u(30), 'inviter+2@gmail.com', now(), false),
  (pg_temp.u(31), null, null, true),
  (pg_temp.u(32), '0xabc@smartwallet.th3vault.art', now(), false),
  (pg_temp.u(33), 'old@x.com', now() - interval '30 days', false),
  (pg_temp.u(34), 'Friend2+again@x.com', now(), false);

do $$
declare c text; r jsonb; n int;
begin
  perform pg_temp.act(1);
  r := get_my_invite(); c := r->>'code';
  assert length(c) = 10 and get_my_invite()->>'code' = c, 'code is stable';
  assert claim_invite(c)->>'error' = 'OWN_INVITE', 'self';
  perform pg_temp.act(30); assert claim_invite(c)->>'error' = 'OWN_INVITE', 'own gmail alias';
  perform pg_temp.act(31); assert claim_invite(c)->>'error' = 'NEEDS_EMAIL', 'guest';
  assert get_my_invite()->>'error' = 'NOT_SIGNED_IN', 'guest has no link';
  perform pg_temp.act(32); assert claim_invite(c)->>'error' = 'NEEDS_EMAIL', 'wallet';
  perform pg_temp.act(33); assert claim_invite(c)->>'error' = 'NOT_NEW', 'old account';
  perform pg_temp.act(2);  assert claim_invite('nope')->>'error' = 'INVALID_INVITE', 'bad code';
  assert (claim_invite(upper(c))->>'success')::boolean and pg_temp.credits(2) = 1, 'friend paid';
  assert claim_invite(c)->>'error' = 'ALREADY_INVITED' and pg_temp.credits(2) = 1, 'friend paid once';
  perform pg_temp.act(34); assert claim_invite(c)->>'error' = 'ALREADY_INVITED', 'same inbox';

  perform pg_temp.act(1); r := get_my_invite();
  assert (r->>'joined')::int = 1 and (r->>'paid')::int = 0 and pg_temp.credits(1) = 0, 'not paid before a clear';
  insert into gameplay_records values (pg_temp.u(2), 'NONE');
  assert (get_my_invite()->>'newPulls')::int = 0, 'failed run does not count';
  insert into gameplay_records values (pg_temp.u(2), 'BRONZE'), (pg_temp.u(2), 'GOLD');
  assert (get_my_invite()->>'newPulls')::int = 1 and pg_temp.credits(1) = 1, 'paid on clear';
  assert (get_my_invite()->>'newPulls')::int = 0 and pg_temp.credits(1) = 1, 'paid once';

  for n in 3..20 loop
    perform pg_temp.act(n); assert (claim_invite(c)->>'success')::boolean, 'friend ' || n;
    insert into gameplay_records values (pg_temp.u(n), 'SILVER');
  end loop;
  perform pg_temp.act(1); r := get_my_invite();
  assert pg_temp.credits(1) = 10 and (r->>'paid')::int = 10 and (r->>'joined')::int = 19, 'cap';

  delete from auth.users where id = pg_temp.u(2);
  insert into auth.users values (pg_temp.u(40), 'friend2@x.com', now(), false);
  perform pg_temp.act(40); assert claim_invite(c)->>'error' = 'ALREADY_INVITED', 'rejoin after delete';
  assert not has_table_privilege('authenticated', 'public.invites', 'select'), 'table closed';
  assert not has_function_privilege('anon', 'public.claim_invite(text)', 'execute'), 'anon closed';
end $$;
\echo player_invites: all checks passed
