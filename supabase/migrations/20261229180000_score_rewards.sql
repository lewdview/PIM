-- Score rewards (2026-12-29). What a good run pays, once per song:
--   Gen 0 chart         clear: 1 Gen 0 card · 80%: 2 more · 93%: 3 more, one Rare or better
--   Gen 0 Deluxe chart  93%: that song's own Bombshell card
--   Gen 1 weekly song   93% on either chart: 1 Gen 1 card (vault-engine checks the song is out)
-- They replace the free / taste / special_picks / alpha / prophecy packs. An old payout counts for the steps it
-- covers, so nobody is paid twice and nobody loses anything. Keep in step with src/lib/scoreRewards.ts. Idempotent.

begin;

alter table public.gameplay_reward_payouts drop constraint if exists gameplay_reward_payouts_tier_check;
alter table public.gameplay_reward_payouts add constraint gameplay_reward_payouts_tier_check check (tier in (
  'free', 'taste', 'special_picks', 'alpha', 'prophecy',
  'score_clear', 'score_80', 'score_93', 'score_bombshell', 'score_gen1'));

do $patch$
declare v_def text; v_new text; v_from integer; v_to integer;
begin
  v_def := pg_get_functiondef('public.begin_vault_fulfillment(text,uuid,text,text,text,jsonb)'::regprocedure);
  if v_def not like '%score_clear%' then
    v_from := position($a$  if p_kind = 'run_reward' then$a$ in v_def);
    v_to := position($a$  elsif p_kind = 'campaign_reward' then$a$ in v_def);
    if v_from = 0 or v_to < v_from then raise exception 'begin_vault_fulfillment has changed: add score rewards by hand'; end if;
    execute substr(v_def, 1, v_from - 1) || $b$  if p_kind = 'run_reward' then
    if p_category in ('free','taste','special_picks','alpha','prophecy') then raise exception 'Score rewards have changed. Reload the page to claim yours'; end if;
    if p_size <> 'single' or p_category not in ('score_clear','score_80','score_93','score_bombshell','score_gen1') then raise exception 'Invalid run reward tier'; end if;
    select * into v_rec from public.gameplay_records where id::text = p_details->>'recordId';
    if not found or v_rec.user_id <> p_owner then raise exception 'Run record not found'; end if;
    if v_rec.timestamp is null or v_rec.accuracy is null or v_rec.timestamp < now() - interval '30 minutes' or v_rec.timestamp > now() + interval '30 seconds' then
      raise exception 'Run is outside the claim window';
    end if;
    if v_rec.medal is null or v_rec.medal not in ('BRONZE','SILVER','GOLD','PLATINUM') then raise exception 'Run did not clear'; end if;
    v_need := case p_category when 'score_clear' then 0 when 'score_80' then 80 else 93 end;
    if v_rec.accuracy < v_need then raise exception 'Unearned reward tier'; end if;
    v_song := public.normalize_song_id(v_rec.song_id);
    if p_category = 'score_gen1' then
      v_song := regexp_replace(v_song, '_deluxe$', '');
      if v_song !~ '^audius-[A-Za-z0-9_-]+$' then raise exception 'Unsupported reward song'; end if;
    else
      if v_song !~ (case when p_category = 'score_bombshell' then '^day-[0-9]{3}_deluxe$' else '^day-[0-9]{3}$' end) then raise exception 'Unsupported reward song'; end if;
      v_day := substring(v_song from 5 for 3)::integer;
      if not exists(select 1 from public.vault_collections where owner_id=p_owner
        and card_id in ('card-'||v_day,'bombshell-'||v_day,'genone-'||v_day,'day-'||lpad(v_day::text,3,'0')))
        and not exists(select 1 from public.user_fragments where user_id=p_owner and amount >= 10
          and fragment_id in ('card-'||v_day,'bombshell-'||v_day,'genone-'||v_day,'day-'||v_day,'day-'||lpad(v_day::text,3,'0'))) then
        raise exception 'Song ownership or Award Play unlock required';
      end if;
    end if;
    if p_key <> 'run:' || p_owner || ':' || v_song || ':' || p_category then raise exception 'Invalid run receipt key'; end if;
    if exists(select 1 from public.gameplay_reward_payouts where user_id = p_owner and song_id = v_song
      and (tier = p_category
        or (p_category = 'score_clear' and tier in ('free','taste','special_picks','alpha','prophecy'))
        or (p_category = 'score_80' and tier in ('special_picks','alpha','prophecy'))
        or (p_category = 'score_93' and tier in ('alpha','prophecy')))) then raise exception 'Reward already paid'; end if;
    p_details := jsonb_build_object('recordId',v_rec.id::text,'songId',v_song);

$b$ || substr(v_def, v_to);
  end if;

  v_def := pg_get_functiondef('public.complete_vault_fulfillment(text,uuid,jsonb)'::regprocedure);
  if v_def not like '%score_clear%' then
    v_new := replace(v_def, $a$when 'prophecy' then 'legendary' end;$a$,
      $b$when 'prophecy' then 'legendary'
      when 'score_clear' then 'common' when 'score_80' then 'rare' when 'score_93' then 'epic' else 'legendary' end;$b$);
    if v_new = v_def then raise exception 'complete_vault_fulfillment has changed: add score rewards by hand'; end if;
    execute v_new;
  end if;
end $patch$;

commit;
