-- Tell members, guests and crawlers apart.
--
-- Every new visitor is signed in as an anonymous guest, and search and AI crawlers run the site's scripts,
-- so they got accounts as well: about 4,200 of the 4,986 guests by January 2, 2027. A session keeps the
-- browser name it was opened with, which is what sorts them here. Nothing is deleted.

-- Same list as src/utils/crawler.ts and CRAWLER in vault-engine.
create or replace function public.is_crawler_agent(p_agent text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_agent, '') ~* '(^|[^u])bot\M|crawler|spider|externalagent|webindexer|facebookexternalhit|headless'
$$;

create or replace function public.crawler_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u where u.is_anonymous
    and exists (select 1 from auth.sessions s where s.user_id = u.id)
    and not exists (select 1 from auth.sessions s where s.user_id = u.id and not public.is_crawler_agent(s.user_agent))
$$;
revoke all on function public.crawler_ids() from public, anon, authenticated;
grant execute on function public.crawler_ids() to service_role;

-- The player count on the home page: people only.
create or replace function public.get_public_counts() returns jsonb
language sql stable security definer set search_path to 'public', 'pg_catalog' as $$
  select jsonb_build_object(
    'players', (select count(*) from public.profiles) - (select count(*) from public.profiles p where p.id in (select public.crawler_ids())),
    'cards',   (select count(*) from public.vault_collections)
  );
$$;

-- The admin totals: crawlers are counted on their own line, out of the users.
create or replace function public.get_user_card_stats() returns json
language sql stable security definer set search_path to 'public', 'pg_catalog' as $$
  with bots as (select public.crawler_ids() as id),
  people as (select p.id, p.tokens, p.total_burns, coalesce(u.is_anonymous, false) as guest
    from public.profiles p left join auth.users u on u.id = p.id where p.id not in (select id from bots)),
  holders as (select distinct owner_id from public.vault_collections where owner_id in (select id from people))
  select json_build_object(
    'total_users', (select count(*) from people),
    'members', (select count(*) from people where not guest),
    'guests', (select count(*) from people where guest),
    'crawlers', (select count(*) from bots),
    'users_with_cards', (select count(*) from holders),
    'users_without_cards', (select count(*) from people) - (select count(*) from holders),
    'total_cards', (select count(*) from public.vault_collections),
    'total_tokens', (select coalesce(sum(tokens), 0) from people),
    'total_burns', (select coalesce(sum(total_burns), 0) from people)
  );
$$;

-- The admin directory: the newest 1000 people, each marked member or guest. Crawlers would fill most of it.
create or replace function public.admin_accounts() returns jsonb
language plpgsql stable security definer set search_path to 'public', 'pg_catalog' as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('kind', case when x.guest then 'guest' else 'member' end) order by p.created_at desc), '[]')
    from (select p2.id, coalesce(u.is_anonymous, false) as guest from public.profiles p2 left join auth.users u on u.id = p2.id
      where p2.id not in (select public.crawler_ids()) order by p2.created_at desc limit 1000) x
    join public.profiles p on p.id = x.id);
end $$;
revoke all on function public.admin_accounts() from public, anon;
grant execute on function public.admin_accounts() to authenticated, service_role;
