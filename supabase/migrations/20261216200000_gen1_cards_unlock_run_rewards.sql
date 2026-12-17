-- Gen 1 cards (card_id 'genone-<day>') unlock a song's prizes like Gen 0 and Bombshell cards do.
-- Without this, a player who only holds the Gen 1 card of a song can play it but not be paid.
-- Same function as 20261207090000_reward_payment_reconciliation.sql with 'genone-<day>' added to the
-- two ownership lists (cards and shards). Changes nothing for existing cards. Safe to apply early.

CREATE OR REPLACE FUNCTION public.begin_vault_fulfillment(p_key text, p_owner uuid, p_kind text, p_category text, p_size text, p_details jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_op public.vault_fulfillments%rowtype; v_rec public.gameplay_records%rowtype;
  v_song text; v_rank integer; v_earned integer; v_month integer; v_milestone integer;
  v_start date; v_regular integer; v_need integer; v_cleared integer; v_prior boolean; v_day integer;
  v_ladder text[] := array['free','taste','special_picks','alpha','prophecy'];
begin
  if p_owner is null or length(p_key) not between 1 and 240 then raise exception 'Invalid fulfillment'; end if;
  -- Serialize both the initial claim and lease renewal for this operation.
  perform pg_advisory_xact_lock(hashtextextended(p_key, 0));
  select * into v_op from public.vault_fulfillments where operation_key = p_key for update;
  if found then
    if v_op.owner_id <> p_owner or v_op.kind <> p_kind then raise exception 'Fulfillment owner or kind mismatch'; end if;
    if v_op.completed_at is not null then return jsonb_build_object('status','completed','result',v_op.result); end if;
    if v_op.started_at > now() - interval '5 minutes' then return jsonb_build_object('status','busy'); end if;
    -- An older worker's lease can no longer commit after this renewal.
    update public.vault_fulfillments set lease = gen_random_uuid(), started_at = now()
      where operation_key = p_key returning * into v_op;
    return jsonb_build_object('status','reserved','key',p_key,'lease',v_op.lease,
      'category',v_op.category,'size',v_op.size,'details',v_op.details);
  end if;

  if p_kind = 'run_reward' then
    v_rank := array_position(v_ladder, p_category);
    if v_rank is null or p_size <> 'single' then raise exception 'Invalid run reward tier'; end if;
    select * into v_rec from public.gameplay_records where id::text = p_details->>'recordId';
    if not found or v_rec.user_id <> p_owner then raise exception 'Run record not found'; end if;
    if v_rec.timestamp is null or v_rec.accuracy is null or v_rec.timestamp < now() - interval '30 minutes' or v_rec.timestamp > now() + interval '30 seconds' then
      raise exception 'Run is outside the claim window';
    end if;
    if v_rec.medal is null or v_rec.medal not in ('BRONZE','SILVER','GOLD','PLATINUM') then raise exception 'Run did not clear'; end if;
    v_earned := case when v_rec.accuracy >= 97 then 5 when v_rec.accuracy >= 93 then 4
      when v_rec.accuracy >= 80 then 3 when v_rec.accuracy >= 60 then 2 else 1 end;
    if (v_rec.medal = 'PLATINUM' and v_rank > v_earned) or
       (v_rec.medal <> 'PLATINUM' and v_rank <> v_earned) then raise exception 'Unearned reward tier'; end if;
    v_song := public.normalize_song_id(v_rec.song_id);
    if v_song !~ '^day-[0-9]{3}(_deluxe)?$' then raise exception 'Unsupported reward song'; end if;
    v_day := substring(v_song from 5 for 3)::integer;
    if not exists(select 1 from public.vault_collections where owner_id=p_owner
      and card_id in ('card-'||v_day,'bombshell-'||v_day,'genone-'||v_day,'day-'||lpad(v_day::text,3,'0')))
      and not exists(select 1 from public.user_fragments where user_id=p_owner and amount >= 10
        and fragment_id in ('card-'||v_day,'bombshell-'||v_day,'genone-'||v_day,'day-'||v_day,'day-'||lpad(v_day::text,3,'0'))) then
      raise exception 'Song ownership or Award Play unlock required';
    end if;
    if p_key <> 'run:' || p_owner || ':' || v_song || ':' || p_category then raise exception 'Invalid run receipt key'; end if;
    if exists(select 1 from public.gameplay_reward_payouts
      where user_id = p_owner and song_id = v_song and tier = p_category) then raise exception 'Reward already paid'; end if;
    if to_regclass('public.gameplay_reward_grants') is not null then
      execute 'select exists(select 1 from public.gameplay_reward_grants where user_id=$1 and reward_key=$2)'
        into v_prior using p_owner,'song:'||v_song||':'||p_category;
      if v_prior then raise exception 'Legacy reward already paid'; end if;
    end if;
    p_details := jsonb_build_object('recordId',v_rec.id::text,'songId',v_song);

  elsif p_kind = 'campaign_reward' then
    v_month := (p_details->>'month')::integer; v_milestone := (p_details->>'milestone')::integer;
    if v_month is null or v_month not between 1 and 12 or v_milestone is null or v_milestone not between 1 and 3
      or p_size <> 'single' or (v_milestone = 1 and p_category <> 'taste')
      or (v_milestone > 1 and p_category not in ('light','dark')) then raise exception 'Invalid campaign reward'; end if;
    if p_key <> 'campaign:' || p_owner || ':' || v_month || ':' || v_milestone then raise exception 'Invalid campaign key'; end if;
    if to_regclass('public.campaign_milestone_claims') is not null then
      execute 'select exists(select 1 from public.campaign_milestone_claims c where to_jsonb(c)->>''user_id''=$1
        and coalesce(to_jsonb(c)->>''month_num'',to_jsonb(c)->>''chapter'')=$2
        and coalesce(to_jsonb(c)->>''milestone_num'',to_jsonb(c)->>''milestone_index'')=$3)'
        into v_prior using p_owner::text,v_month::text,v_milestone::text;
      if v_prior then raise exception 'Campaign reward already paid'; end if;
    end if;
    v_start := make_date(2026,v_month,1);
    -- Count full-month regular entries; do not move the milestone on each release day.
    v_regular := extract(day from (v_start + interval '1 month - 1 day'))::integer - 5;
    v_need := case v_milestone when 1 then 5 when 2 then 15 else v_regular end;
    select count(*) into v_cleared from public.campaign_clears c
      where c.user_id = p_owner and c.medal <> 'NONE' and c.song_id ~ '^day-[0-9]{3}$'
      and (date '2026-01-01' + substring(c.song_id from 5)::integer - 1) between v_start and v_start + v_regular - 1
      -- campaign_clears alone is client-writable through its RPC: require a submitted clear too.
      and exists(select 1 from public.gameplay_records g where g.user_id = p_owner
        and public.normalize_song_id(g.song_id) = c.song_id and g.medal in ('BRONZE','SILVER','GOLD','PLATINUM'));
    if v_cleared < v_need then raise exception 'Campaign milestone not earned'; end if;

  elsif p_kind = 'restitution_reward' then
    if p_size<>'single' or array_position(v_ladder,p_category) is null then raise exception 'Invalid restitution tier'; end if;
    if p_key <> 'restore:'||(p_details->>'approvalId') then raise exception 'Invalid restitution key'; end if;
    perform 1 from public.reward_restitution_approvals where id::text=p_details->>'approvalId'
      and user_id=p_owner and tier=p_category and fulfilled_at is null for update;
    if not found then raise exception 'No unfulfilled restitution approval'; end if;
  elsif p_kind = 'claw' then
    if p_key !~ ('^claw:' || p_owner || ':[0-9a-f-]{36}$') then raise exception 'Invalid claw request ID'; end if;
    if coalesce((select credits from public.claw_credits where owner_id=p_owner),0) < 1 then raise exception 'NO_CLAW_CREDITS'; end if;
  elsif p_kind = 'stripe' then
    if p_key <> 'stripe:' || (p_details->>'sessionId') or p_details->>'sessionId' !~ '^cs_' then raise exception 'Invalid Stripe key'; end if;
  else raise exception 'Invalid fulfillment kind';
  end if;
  insert into public.vault_fulfillments(operation_key,owner_id,kind,category,size,details)
    values(p_key,p_owner,p_kind,p_category,p_size,p_details) returning * into v_op;
  return jsonb_build_object('status','reserved','key',p_key,'lease',v_op.lease,
    'category',v_op.category,'size',v_op.size,'details',v_op.details);
end $function$;
