"""Run the reconciliation migration on isolated PostgreSQL 16, including real concurrency.

pip install pgserver psycopg2-binary
python supabase/tests/reward_payment_reconciliation.py
Or set PIM_TEST_PG_BIN to an installed PostgreSQL 16's bin folder instead of installing pgserver.

The bootstrap models the referenced Supabase tables/RPCs; it is not a production-schema dump.
No network service other than a temporary local PostgreSQL is contacted.
"""
import concurrent.futures
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time
import unittest
import uuid

import psycopg2
from psycopg2.extras import Json

ROOT = Path(__file__).resolve().parents[2]
A = '11111111-1111-4111-8111-111111111111'
B = '22222222-2222-4222-8222-222222222222'
URI = ''

BOOTSTRAP = """
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
create function public.is_admin() returns boolean language sql stable as $$select false$$;
create table public.profiles(id uuid primary key references auth.users, tokens integer default 0,
 tokens_earned_total integer default 0,total_pulls integer default 0,pulls_since_rare_plus integer default 0,pity_counter integer default 0);
create table public.admin_config(id integer, config jsonb);
insert into public.admin_config values(1,'{"ultraRewardMax":5}');
create table public.vault_collections(id uuid primary key default gen_random_uuid(),owner_id uuid references auth.users,
 card_id text not null,rarity text not null,source text,is_echo boolean,echo_generation integer,echo_source_day integer,
 edition integer,max_supply integer,proof text,ultra_reward jsonb,claimed_at timestamptz,fingerprint text,
 check(card_id <> 'bad-card'));
create table public.global_supply(card_id_rarity text primary key,supply integer not null default 0);
create table public.user_fragments(user_id uuid,fragment_id text,amount integer);
create table public.echo_pool(id uuid primary key);
create function public.increment_supply(p_card_id_rarity text,p_max_supply integer) returns integer
language plpgsql as $$declare n integer; begin
 insert into public.global_supply values(p_card_id_rarity,1) on conflict(card_id_rarity)
 do update set supply=global_supply.supply+1 where global_supply.supply<p_max_supply returning supply into n;
 return coalesce(n,-1); end $$;
create function public.has_ultra_reward(v anyelement) returns boolean language sql immutable
as $$select v is not null and v::text not in ('false','null','','{}')$$;
create function public.normalize_song_id(v text) returns text language sql immutable as $$
 select case when v ~* '^(day|card)-[0-9]{1,3}$' then 'day-'||lpad(split_part(v,'-',2),3,'0') else v end $$;
create table public.gameplay_records(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users,
 song_id text, accuracy numeric, max_combo integer, medal text, timestamp timestamptz default now(), pack_rewarded boolean default false,reward_tier text default 'none');
create table public.campaign_clears(user_id uuid,song_id text,medal text,primary key(user_id,song_id));
-- Mirrors production's deployed stripe_orders (checked 2026-12-13), not the repo's assumed shape.
create table public.stripe_orders(id uuid primary key default gen_random_uuid(),stripe_session_id text not null unique,
 user_id uuid not null references auth.users,pack_category text not null,tier text not null,card_count integer not null,
 amount_cents integer not null,status text default 'pending' check(status in ('pending','paid','fulfilled','failed')),cards_minted jsonb,created_at timestamptz default now(),fulfilled_at timestamptz);
"""


def sql(query, params=()):
    with psycopg2.connect(URI) as conn:
        with conn.cursor() as cur:
            cur.execute(query, params or None)
            return cur.fetchall() if cur.description else []


def begin(key, kind='stripe', category='taste', details=None, owner=A, size='single'):
    return sql('select public.begin_vault_fulfillment(%s,%s,%s,%s,%s,%s)',
               (key, owner, kind, category, size, Json(details or {})))[0][0]


def complete(op, cards):
    return sql('select public.complete_vault_fulfillment(%s,%s,%s)',
               (op['key'], op['lease'], Json(cards)))[0][0]


def card(owner=A, ultra=False, name='card-1'):
    return dict(owner_id=owner, card_id=name, rarity='common', source='pack_taste',
                is_echo=False, echo_generation=0, edition=1, max_supply=1000,
                ultra_reward={'type': 'custom_song'} if ultra else None,
                claimed_at='2026-11-09T00:00:00Z', _supply_key='1-common')


def stripe(key, owner=A, category='taste', **extra):
    return begin('stripe:' + key, category=category, owner=owner,
                 details=dict(sessionId=key, amountCents=99, currency='usd', **extra))


class SettlementTests(unittest.TestCase):
    def setUp(self):
        sql('truncate vault_fulfillments,reward_restitution_approvals,gameplay_reward_payouts,vault_collections,global_supply,echo_pool,gameplay_records,campaign_clears,claw_purchases,claw_pulls,claw_credits,stripe_orders')
        # These tests count exact cards. The shard tests turn the drops on.
        sql('truncate song_shards; alter table vault_collections disable trigger drop_song_shards')
        sql('update profiles set tokens=0,tokens_earned_total=0,total_pulls=0,pulls_since_rare_plus=0,pity_counter=0')

    def record(self, owner=A, song='day-001', accuracy=98, medal='PLATINUM', age='0 minutes'):
        return str(sql("insert into gameplay_records(user_id,song_id,accuracy,medal,timestamp) values(%s,%s,%s,%s,now()-%s::interval) returning id",
                       (owner,song,accuracy,medal,age))[0][0])

    def reward(self, rec, tier='score_93', song='day-001', owner=A):
        # Player A owns Day 1. The card is only there for the check, so the tests can count what gets paid.
        own=sql("insert into vault_collections(owner_id,card_id,rarity,source) values(%s,'card-1','common','own') returning id",(A,))[0][0]
        try: return begin(f'run:{owner}:{song}:{tier}', 'run_reward', tier, {'recordId': rec}, owner)
        finally: sql('delete from vault_collections where id=%s',(own,))

    def test_browser_webhook_race_credits_tokens_once(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            ops = list(pool.map(lambda _: stripe('cs_race',category='token_bundle',tokenAmount=200),range(12)))
        ready = [o for o in ops if o['status']=='reserved']
        self.assertEqual(len(ready),1)
        r=complete(ready[0],[])
        self.assertEqual(r['newBalance'],200)
        self.assertEqual(stripe('cs_race',category='token_bundle',tokenAmount=200)['result'],r)
        self.assertEqual(sql('select tokens from profiles where id=%s',(A,))[0][0],200)

    def test_concurrent_completion_same_receipt_mints_once(self):
        op=stripe('cs_pack')
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            results=list(pool.map(lambda _: complete(op,[card()]),range(12)))
        self.assertTrue(all(r==results[0] for r in results))
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],1)
        self.assertEqual(sql('select supply from global_supply')[0][0],1)
        self.assertEqual(sql('select total_pulls from profiles where id=%s',(A,))[0][0],1)

    def test_hobby_box_delivers_120_cards_with_their_own_numbers(self):
        op=stripe('cs_box',category='wax')
        complete(op,[{**card(name='genone-77'),'_supply_key':'genone-77-common'} for _ in range(120)])
        self.assertEqual(sql('select count(*),count(distinct edition),max(edition) from vault_collections')[0],(120,120,120))
        self.assertEqual(sql("select status from stripe_orders where stripe_session_id='cs_box'")[0][0],'completed')

    # ── Friend packs ──
    def gift(self, sender=A):
        sql("create or replace function auth.uid() returns uuid language sql stable as $$select '%s'::uuid$$" % sender)
        return sql('select get_my_gift()')[0][0]

    def friends(self):
        sql('truncate pack_gifts')
        sql("update auth.users set email=case when id=%s then 'sender@gmail.com' else 'friend@gmail.com' end,email_confirmed_at=now(),is_anonymous=false",(A,))

    def open_gift(self, code, owner=B):
        op=begin('gift:'+code,'gift','wax',{'code':code},owner)
        return op if op['status']!='reserved' else complete(op,[{**card(owner,name='genone-77'),'_supply_key':'genone-77-common'} for _ in range(5)])

    def test_a_friend_pack_opens_once_for_one_friend(self):
        self.friends(); code=self.gift()['code']
        self.assertEqual(self.gift()['code'],code,'one link a day')
        with self.assertRaisesRegex(psycopg2.Error,'for a friend'): self.open_gift(code,A)
        self.assertEqual(len(self.open_gift(code)['cards']),5)
        self.assertEqual(self.open_gift(code)['status'],'completed','a second tap shows the same cards')
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],5)
        self.assertEqual(sql('select peek_gift(%s)',(code,))[0][0]['opened'],True)

    def test_an_inbox_opens_one_friend_pack_a_week_and_links_run_out(self):
        self.friends()
        for i,day in enumerate(('1','2','3')): sql("insert into pack_gifts(code,sender_id,sender_key,sent_on) values(%s,%s,'s',current_date-%s::int)",(f'aaaaaaaaaaa{i}',A,day))
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            def attempt(c):
                try: self.open_gift(c); return 'ok'
                except psycopg2.Error as e: return str(e)
            got=sorted(pool.map(attempt,('aaaaaaaaaaa0','aaaaaaaaaaa1')))
        self.assertEqual(got.count('ok'),1,got); self.assertIn('one friend pack a week',''.join(got))
        sql("update pack_gifts set opened_at=opened_at-interval '8 days' where opened_at is not null; update pack_gifts set created_at=now()-interval '15 days' where code='aaaaaaaaaaa2'")
        with self.assertRaisesRegex(psycopg2.Error,'run out'): self.open_gift('aaaaaaaaaaa2')

    def test_friend_packs_need_a_real_email(self):
        self.friends(); code=self.gift()['code']
        for change in ("is_anonymous=true","email_confirmed_at=null","email='x@wallet.th3vault.art'"):
            sql("update auth.users set is_anonymous=false,email_confirmed_at=now(),email='friend@gmail.com' where id=%s",(B,)); sql(f"update auth.users set {change} where id=%s",(B,))
            with self.assertRaisesRegex(psycopg2.Error,'Sign in with your email'): self.open_gift(code)
        sql("update auth.users set is_anonymous=false,email_confirmed_at=now(),email='Sen.der+2@gmail.com' where id=%s",(B,))
        with self.assertRaisesRegex(psycopg2.Error,'for a friend'): self.open_gift(code)

    def test_admin_page_counts_sales_mythics_and_stuck_packs(self):
        self.friends(); self.mythics(); complete(stripe('cs_dash',category='wax'),[card()])
        stripe('cs_stuck'); sql("update vault_fulfillments set started_at=now()-interval '1 hour' where completed_at is null")
        d=sql('select admin_gen1_dashboard()')[0][0]
        self.assertEqual((d['sales'][0]['category'],d['sales'][0]['paid'],d['sales'][0]['cents']),('wax',1,99))
        self.assertEqual([x['operation_key'] for x in d['stuck']],['stripe:cs_stuck'])
        tk=next(m for m in d['mythics'] if m['cardId']=='genone-901')
        self.assertEqual(tk['counters'].get('wax'),75); self.assertEqual(len(d['days']),14); self.assertEqual(d['days'][-1]['cents'],99)

    def test_every_wax_legendary_pays_one_foil_prize_once(self):
        sql('truncate wax_foils')
        sql("insert into vault_collections(owner_id,card_id,rarity,source) select %s,'genone-77','legendary','pack_wax' from generate_series(1,400)",(A,))
        for cid,rarity,source,owner in [('genone-802','legendary','pack_wax',A),('genone-5','rare','pack_wax',A),('genone-5','legendary','daily_claim',A),('genone-77','legendary','pack_wax',B)]:
            sql('insert into vault_collections(owner_id,card_id,rarity,source) values(%s,%s,%s,%s)',(owner,cid,rarity,source))
        sql("create or replace function auth.uid() returns uuid language sql stable as $$select '%s'::uuid$$" % A)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            got=list(pool.map(lambda _: sql('select open_wax_foils()')[0][0],range(6)))
        self.assertTrue(all(g==got[0] for g in got)); self.assertEqual(len(got[0]),400)
        n={p:list(got[0].values()).count(p) for p in ('sparks','claw','level_up','pick_day')}
        self.assertTrue(130<n['sparks']<230 and 80<n['claw']<160 and 30<n['level_up']<95 and 15<n['pick_day']<70,n)
        self.assertEqual(sql('select tokens from profiles where id=%s',(A,))[0][0],n['sparks']*100+n['level_up']*150+n['pick_day']*275)
        self.assertEqual(sql('select credits from claw_credits where owner_id=%s',(A,))[0][0],n['claw'])
        self.assertEqual(sql('select count(*) from wax_foils where owner_id=%s',(B,))[0][0],0)

    def mythics(self, opens='1 day'):
        sql('truncate gen1_dedicated,gen1_mythics,wax_foils')
        sql("""insert into gen1_mythics values('genone-901',now()-%s::interval,true,'audius-timezone-kisses',280),
            ('genone-205',now()-%s::interval,true,null,null),('genone-9',now()-%s::interval,false,'day-009',303)""",(opens,)*3)

    def play(self, owner, song, combo, accuracy=97, medal='PLATINUM', age='0 minutes'):
        sql('insert into gameplay_records(user_id,song_id,accuracy,max_combo,medal,timestamp) values(%s,%s,%s,%s,%s,now()-%s::interval)',(owner,song,accuracy,combo,medal,age))

    def dedicated(self, owner, song):
        return sql("select set_config('request.uid',%s,false); select claim_dedicated_mythic(%s)",(owner,song))[0][0]

    def test_mythic_numbers_stay_inside_their_finish(self):
        self.mythics()
        op=stripe('cs_mythic',category='wax')
        got=complete(op,[{**card(name='genone-901'),'rarity':'mythic','max_supply':85,'_supply_key':'mythic-genone-901-wax'} for _ in range(10)])['cards']
        self.assertEqual([c['edition'] for c in got],list(range(76,86)))
        op=stripe('cs_mythic2',category='wax')
        with self.assertRaises(psycopg2.Error): complete(op,[{**card(name='genone-901'),'rarity':'mythic','max_supply':85,'_supply_key':'mythic-genone-901-wax'}])
        self.assertEqual(sql("select count(*) from global_supply where card_id_rarity like 'mythic-genone-9-%%'")[0][0],0,'Dedicated-only songs are never in packs')

    def test_dedicated_card_needs_a_full_combo_and_comes_once(self):
        self.mythics()
        sql("create or replace function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.uid',true),'')::uuid$$")
        self.assertEqual(self.dedicated(A,'audius-timezone-kisses')['error'],'NO_FULL_COMBO')
        self.play(A,'audius-timezone-kisses',279); self.play(A,'day-009',303); self.play(B,'audius-timezone-kisses',300)
        self.play(A,'audius-timezone-kisses',300,age='2 days')
        self.assertEqual(self.dedicated(A,'audius-timezone-kisses')['error'],'NO_FULL_COMBO','too short, another song, another player, or before it opened')
        self.assertEqual(self.dedicated(A,'card-9')['place'],1)
        self.assertEqual(self.dedicated(B,'audius-timezone-kisses')['place'],1)
        self.play(A,'audius-timezone-kisses_deluxe',455)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            got=list(pool.map(lambda _: self.dedicated(A,'audius-timezone-kisses_deluxe'),range(6)))
        self.assertEqual({g['place'] for g in got},{2})
        self.assertEqual(sql("select count(*),max(edition) from vault_collections where card_id='genone-901' and source='dedicated'")[0],(2,1002))
        sql("delete from vault_collections where owner_id=%s and card_id='genone-901'",(A,))
        self.assertTrue(self.dedicated(A,'audius-timezone-kisses')['alreadyOwned'],'burning it does not earn another')
        self.assertEqual(self.dedicated(A,'day-010')['error'],'NO_DEDICATED_CARD')

    def test_unopened_mythics_cannot_be_earned_or_found(self):
        self.mythics(opens='-1 day'); self.play(A,'day-009',400)
        sql("create or replace function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.uid',true),'')::uuid$$")
        self.assertEqual(self.dedicated(A,'day-009')['error'],'NO_DEDICATED_CARD')
        sql("insert into vault_collections(owner_id,card_id,rarity,source) select %s,'genone-77','legendary','pack_wax' from generate_series(1,600)",(A,))
        sql("select set_config('request.uid',%s,false); select open_wax_foils()",(A,))
        self.assertEqual(sql("select count(*) from vault_collections where rarity='mythic'")[0][0],0)

    def test_foils_hide_each_one_take_exactly_once(self):
        self.mythics()
        sql("create or replace function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.uid',true),'')::uuid$$")
        sql("insert into vault_collections(owner_id,card_id,rarity,source) select %s,'genone-77','legendary','pack_wax' from generate_series(1,2500)",(A,))
        prizes=list(sql("select set_config('request.uid',%s,false); select open_wax_foils()",(A,))[0][0].values())
        self.assertEqual(prizes.count('one_take'),2)
        self.assertEqual(sql("select card_id,edition,source from vault_collections where rarity='mythic' order by card_id"),[('genone-205',91,'wax_foil'),('genone-901',91,'wax_foil')])

    def test_wrong_owner_and_stale_lease_rejected(self):
        op=stripe('cs_fence')
        with self.assertRaises(psycopg2.Error): stripe('cs_fence',owner=B)
        sql("update vault_fulfillments set started_at=now()-interval '6 minutes'")
        newer=stripe('cs_fence')
        with self.assertRaises(psycopg2.Error): complete(op,[card()])
        sql('select release_vault_fulfillment(%s,%s)',(op['key'],op['lease']))
        self.assertEqual(complete(newer,[card()])['success'],True)

    def test_failed_claw_batch_rolls_back_credit_cards_supply_and_logs(self):
        sql('insert into claw_credits(owner_id,credits) values(%s,1)',(A,))
        op=begin(f'claw:{A}:{uuid.uuid4()}','claw','taste',{'won':True})
        with self.assertRaises(psycopg2.Error): complete(op,[card(),card(name='bad-card')])
        self.assertEqual(sql('select credits from claw_credits')[0][0],1)
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],0)
        self.assertEqual(sql('select count(*) from global_supply')[0][0],0)
        self.assertEqual(sql('select count(*) from claw_pulls')[0][0],0)
        self.assertTrue(complete(op,[card()])['won'])
        self.assertEqual(sql('select credits from claw_credits')[0][0],0)

    def test_two_claw_events_cannot_spend_one_credit(self):
        sql('insert into claw_credits(owner_id,credits) values(%s,1)',(A,))
        ops=[begin(f'claw:{A}:{uuid.uuid4()}','claw','taste',{'won':True}) for _ in range(2)]
        def attempt(op):
            try: return complete(op,[card()])['success']
            except psycopg2.Error: return False
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sum(pool.map(attempt,ops)),1)
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],1)

    def test_claw_checkout_and_slip(self):
        op=stripe('cs_claw',category='claw_pull',pulls=1)
        complete(op,[]);complete(op,[])
        self.assertEqual(sql('select credits from claw_credits')[0][0],1)
        slip=begin(f'claw:{A}:{uuid.uuid4()}','claw','taste',{'won':False})
        r=complete(slip,[])
        self.assertFalse(r['won']);self.assertEqual(r['credits'],0)
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],0)

    def test_one_great_run_pays_every_step_once(self):
        rec=self.record()
        for t in ['score_93','score_clear','score_80']: complete(self.reward(rec,t),[card()])
        self.assertEqual(sql('select count(*) from gameplay_reward_payouts')[0][0],3)
        self.assertEqual(sql('select reward_tier from gameplay_records')[0][0],'epic')
        rec2=self.record()
        self.assertEqual(self.reward(rec2)['status'],'completed')
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],3)

    def test_each_step_needs_its_own_accuracy(self):
        for acc,paid in [(45,['score_clear']),(79.99,['score_clear']),(80,['score_clear','score_80']),(92.99,['score_clear','score_80']),(93,['score_clear','score_80','score_93'])]:
            self.setUp(); rec=self.record(accuracy=acc,medal='GOLD')
            for t in ['score_clear','score_80','score_93']:
                if t in paid: self.assertTrue(complete(self.reward(rec,t),[card()])['success'])
                else:
                    with self.assertRaisesRegex(psycopg2.Error,'Unearned'): self.reward(rec,t)

    def test_old_payouts_cover_the_steps_they_paid(self):
        for old,left in [('free',['score_80','score_93']),('taste',['score_80','score_93']),('special_picks',['score_93']),('alpha',[]),('prophecy',[])]:
            self.setUp(); rec=self.record()
            sql("insert into gameplay_reward_payouts(user_id,song_id,tier) values(%s,'day-001',%s)",(A,old))
            for t in ['score_clear','score_80','score_93']:
                if t in left: self.assertEqual(self.reward(rec,t)['status'],'reserved')
                else:
                    with self.assertRaisesRegex(psycopg2.Error,'already paid'): self.reward(rec,t)

    def test_the_old_reward_packs_ask_for_a_reload(self):
        rec=self.record()
        for t in ['free','taste','special_picks','alpha','prophecy']:
            with self.assertRaisesRegex(psycopg2.Error,'Reload the page'): self.reward(rec,t)

    def test_deluxe_pays_its_bombshell_once_and_nothing_else(self):
        rec=self.record(song='day-001_deluxe',accuracy=93); song='day-001_deluxe'
        for t in ['score_clear','score_80','score_93','score_gen1']:
            with self.assertRaisesRegex(psycopg2.Error,'Unsupported'): self.reward(rec,t,song)
        op=self.reward(rec,'score_bombshell',song)
        self.assertEqual(op['details']['songId'],song)
        complete(op,[card(name='bombshell-1')])
        self.assertEqual(self.reward(self.record(song=song),'score_bombshell',song)['status'],'completed')
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],1)
        with self.assertRaisesRegex(psycopg2.Error,'Unearned'): self.reward(self.record(song='day-001_deluxe',accuracy=92,owner=A),'score_bombshell','day-001_deluxe-x')
        with self.assertRaisesRegex(psycopg2.Error,'Unsupported'): self.reward(self.record(),'score_bombshell')

    def test_a_weekly_song_pays_once_across_both_charts_without_owning_it(self):
        song='audius-timezone-kisses'
        with self.assertRaisesRegex(psycopg2.Error,'Unearned'): self.reward(self.record(owner=B,song=song,accuracy=92),'score_gen1',song,B)
        complete(self.reward(self.record(owner=B,song=song+'_deluxe',accuracy=93),'score_gen1',song,B),[card(B,name='genone-77')])
        self.assertEqual(self.reward(self.record(owner=B,song=song),'score_gen1',song,B)['status'],'completed')
        with self.assertRaisesRegex(psycopg2.Error,'Unsupported'): self.reward(self.record(owner=B,song=song),'score_93',song,B)
        with self.assertRaisesRegex(psycopg2.Error,'Unsupported'): self.reward(self.record(),'score_gen1')

    def test_bad_run_proof_is_refused(self):
        for args in [dict(owner=B),dict(age='31 minutes'),dict(age='-2 minutes'),dict(medal='NONE'),dict(accuracy=80,medal='GOLD')]:
            rec=self.record(**args)
            with self.assertRaises(psycopg2.Error): self.reward(rec)
        rec=self.record(accuracy=80,medal='GOLD')
        with self.assertRaises(psycopg2.Error): self.reward(rec,'score_93')
        self.assertTrue(complete(self.reward(rec,'score_80'),[card()])['success'])

    def test_failed_reward_can_retry_without_false_ledger(self):
        rec=self.record();op=self.reward(rec)
        with self.assertRaises(psycopg2.Error): complete(op,[card(name='bad-card')])
        self.assertEqual(sql('select count(*) from gameplay_reward_payouts')[0][0],0)
        self.assertTrue(complete(op,[card()])['success'])

    def test_old_paid_ledger_remains_protected(self):
        rec=self.record()
        sql("insert into gameplay_reward_payouts(user_id,song_id,tier) values(%s,'day-001','prophecy')",(A,))
        with self.assertRaises(psycopg2.Error): self.reward(rec)

    def test_campaign_requires_submitted_clears_and_one_receipt(self):
        for i in range(1,6):
            sql("insert into campaign_clears values(%s,%s,'GOLD')",(A,f'day-{i:03}'))
        key=f'campaign:{A}:1:1'
        with self.assertRaises(psycopg2.Error): begin(key,'campaign_reward','taste',{'month':1,'milestone':1})
        for i in range(1,6): self.record(song=f'day-{i:03}',medal='GOLD',accuracy=85)
        complete(begin(key,'campaign_reward','taste',{'month':1,'milestone':1}),[card()])
        self.assertEqual(begin(key,'campaign_reward','taste',{'month':1,'milestone':1})['status'],'completed')

    def test_ultra_cap_under_concurrent_inserts_and_no_expiring_reservations(self):
        def insert(i):
            # Separate owners avoid serializing solely on the profile lock.
            owner=str(uuid.uuid4());sql('insert into auth.users values(%s)',(owner,));sql('insert into profiles(id) values(%s)',(owner,))
            op=stripe(f'cs_ultra{i}',owner=owner)
            return complete(op,[card(owner,ultra=True)])
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool: list(pool.map(insert,range(16)))
        self.assertEqual(sql('select count(*) from vault_collections where has_ultra_reward(ultra_reward)')[0][0],5)
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],16)

    def test_public_roles_cannot_call_settlement(self):
        for role in ['anon','authenticated']:
            with self.assertRaises(psycopg2.Error):
                sql(f"set role {role}; select begin_vault_fulfillment('x',%s,'stripe','taste','single','{{}}')",(A,))

    def test_distinct_token_sessions_do_not_lose_balance_increments(self):
        ops=[stripe(f'cs_tokens{i}',category='token_bundle',tokenAmount=200) for i in range(8)]
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda op: complete(op,[]),ops))
        self.assertEqual(sql('select tokens from profiles where id=%s',(A,))[0][0],1600)

    def test_empty_pack_and_null_lease_cannot_consume_payment(self):
        op=stripe('cs_empty')
        with self.assertRaises(psycopg2.Error): complete(op,[])
        with self.assertRaises(psycopg2.Error): complete(dict(op,lease=None),[card()])
        self.assertEqual(sql('select count(*) from stripe_orders')[0][0],0)

    def test_restitution_requires_approved_loss_and_cannot_repeat(self):
        sql("insert into gameplay_reward_payouts(user_id,song_id,tier) values(%s,'day-001','prophecy')",(A,))
        args=(A,'day-001','prophecy','Confirmed missing pack from the premium cap incident',Json({'supportTicket':'local-test-1'}))
        approval=str(sql('select approve_reward_restitution(%s,%s,%s,%s,%s)',args)[0][0])
        self.assertEqual(str(sql('select approve_reward_restitution(%s,%s,%s,%s,%s)',args)[0][0]),approval)
        with self.assertRaises(psycopg2.Error): begin('restore:'+str(uuid.uuid4()),'restitution_reward','prophecy',{'approvalId':str(uuid.uuid4())})
        op=begin('restore:'+approval,'restitution_reward','prophecy',{'approvalId':approval})
        with self.assertRaises(psycopg2.Error): complete(op,[card(name='bad-card')])
        self.assertIsNone(sql('select fulfilled_at from reward_restitution_approvals')[0][0])
        complete(op,[card()]);complete(op,[card()])
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],1)
        self.assertEqual(sql('select count(*) from gameplay_reward_payouts where record_id is null')[0][0],1)

    def test_verified_payout_cannot_get_legacy_restitution(self):
        rec=self.record();complete(self.reward(rec),[card()])
        with self.assertRaises(psycopg2.Error):
            sql('select approve_reward_restitution(%s,%s,%s,%s,%s)',
                (A,'day-001','prophecy','Invalid attempt at refunding a verified payout',Json({'ticket':'x'})))

    def test_echo_consumption_rolls_back_and_only_one_pack_consumes_it(self):
        eid=str(uuid.uuid4());sql('insert into echo_pool values(%s)',(eid,))
        echo=dict(card(),_echo_id=eid,is_echo=True)
        op=stripe('cs_echo')
        with self.assertRaises(psycopg2.Error): complete(op,[echo,card(name='bad-card')])
        self.assertEqual(sql('select count(*) from echo_pool')[0][0],1)
        complete(op,[echo])
        with self.assertRaises(psycopg2.Error): complete(stripe('cs_echo2'),[echo])
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],1)

    def test_existing_overcap_ultras_are_preserved(self):
        sql('alter table vault_collections disable trigger enforce_ultra_reward_cap')
        for i in range(7):
            sql("insert into vault_collections(owner_id,card_id,rarity,ultra_reward) values(%s,'card-1','common',%s)",(A,Json({'type':'custom_song','legacy':i})))
        sql('alter table vault_collections enable trigger enforce_ultra_reward_cap')
        sql("update vault_collections set ultra_reward=ultra_reward || '{\"reviewed\":true}'::jsonb")
        complete(stripe('cs_no_more_ultra'),[card(ultra=True)])
        self.assertEqual(sql('select count(*) from vault_collections where has_ultra_reward(ultra_reward)')[0][0],7)

    def test_supply_exhaustion_rolls_back_instead_of_duplicating_edition(self):
        sql("insert into global_supply values('1-common',1)")
        with self.assertRaises(psycopg2.Error): complete(stripe('cs_cap'),[dict(card(),max_supply=1)])
        self.assertEqual(sql('select count(*) from vault_collections')[0][0],0)
        self.assertEqual(sql('select supply from global_supply')[0][0],1)

    def test_score_rewards_need_the_card_and_ignore_old_shards(self):
        rec=self.record(song='day-002')
        sql("insert into user_fragments values(%s,'card-2',10)",(A,))
        with self.assertRaises(psycopg2.Error): self.reward(rec,song='day-002')

    # ── Song shards ──
    def pull(self, card='card-300', rarity='common', owner=A, source='pack_foil'):
        return sql("insert into vault_collections(owner_id,card_id,rarity,source,is_echo) values(%s,%s,%s,%s,false) returning shards",(owner,card,rarity,source))[0][0]

    def shards_on(self):
        sql('truncate vault_collections; alter table vault_collections enable trigger drop_song_shards')

    def test_shards_land_on_one_song_the_player_does_not_own(self):
        for rarity,n in [('common',2),('uncommon',3),('rare',5)]:
            self.setUp(); self.shards_on()
            got=self.pull(rarity=rarity)
            self.assertEqual((got['added'],got['total']),(n,n)); self.assertNotEqual(got['day'],300)
            self.assertEqual(sql('select day,amount from song_shards where user_id=%s',(A,)),[(got['day'],n)])

    def test_ten_shards_hand_over_the_card_once(self):
        self.shards_on(); got=self.pull(rarity='legendary')
        self.assertEqual(got['total'],10); self.assertEqual(got['card']['card_id'],f"card-{got['day']}")
        self.assertEqual(sql("select card_id,rarity,edition,max_supply,shards from vault_collections where source='shards'"),[(f"card-{got['day']}",'common',1,None,None)])
        self.assertEqual(sql('select count(*) from song_shards')[0][0],0)
        self.assertEqual(sql('select card_id_rarity,supply from global_supply'),[(f"shard-{got['day']}",1)])

    def test_shards_add_up_and_never_pass_nine_unfinished(self):
        self.shards_on(); sql('insert into song_shards(user_id,day,amount) select %s,d,9 from generate_series(1,300) d where d<>300',(A,))
        done=[g for g in (self.pull() for _ in range(30)) if g['total']==10]
        self.assertGreater(len(done),10); self.assertTrue(all(g['added']==1 or g['day']>300 for g in done))
        self.assertEqual(sql("select count(*),count(distinct card_id) from vault_collections where source='shards'")[0],(len(done),len(done)))

    def test_pulling_a_card_moves_its_shards_on(self):
        self.shards_on(); sql('insert into song_shards values(%s,300,4)',(A,))
        got=self.pull(card='bombshell-300')
        self.assertEqual(got['added'],6); self.assertEqual(sql('select count(*) from song_shards where day=300')[0][0],0)

    def test_a_player_with_every_song_gets_no_shards(self):
        sql("insert into vault_collections(owner_id,card_id,rarity,source) select %s,'card-'||d,'common','x' from generate_series(1,365) d",(A,))
        sql('alter table vault_collections enable trigger drop_song_shards')
        self.assertIsNone(self.pull()); self.assertEqual(sql('select count(*) from song_shards')[0][0],0)

    def test_fusions_echoes_and_returned_cards_drop_nothing(self):
        self.shards_on(); self.assertIsNone(self.pull(source='fusion'))
        sql("insert into vault_collections(owner_id,card_id,rarity,source,is_echo) values(%s,'card-1','rare','pack_foil',true)",(A,))
        sql("insert into vault_collections(owner_id,card_id,rarity,source,shards) values(%s,'card-1','rare','pack_foil','{\"day\":3}')",(A,))
        self.assertEqual(sql('select count(*) from song_shards')[0][0],0)

    def test_shard_cards_are_numbered_in_the_order_they_are_finished(self):
        self.shards_on(); sql("insert into global_supply values('5-common',1000)")
        for owner in (A,B):
            sql("insert into vault_collections(owner_id,card_id,rarity,source,shards) select %s,'card-'||d,'common','x','{}' from generate_series(1,365) d where d<>5",(owner,))
        self.assertEqual([self.pull(card='card-9',rarity='legendary',owner=o)['card']['edition'] for o in (A,B)],[1,2])

    def test_a_hobby_box_pays_shards_in_one_settlement(self):
        self.shards_on(); op=stripe('cs_box2',category='wax')
        out=complete(op,[{**card(name=f'genone-{i%200+1}'),'_supply_key':f'genone-{i%200+1}-common'} for i in range(120)])
        self.assertEqual(len(out['cards']),120); self.assertTrue(all(c['shards']['total']<=10 for c in out['cards']))
        done=sum(1 for c in out['cards'] if c['shards']['total']==10)
        self.assertEqual(sql("select count(*) from vault_collections where source='shards'")[0][0],done); self.assertGreater(done,5)
        self.assertEqual(sql("select count(*) from (select card_id from vault_collections where source='shards' group by 1 having count(*)>1) z")[0][0],0)

    def test_two_packs_at_once_keep_every_shard(self):
        self.shards_on()
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool: got=list(pool.map(lambda _: self.pull(),range(40)))
        left=sql('select coalesce(sum(amount),0) from song_shards')[0][0]; done=sum(1 for g in got if g['total']==10)
        self.assertEqual(sum(g['added'] for g in got), left+10*done)

    def test_a_guest_keeps_shards_when_signing_up(self):
        sql('insert into song_shards values(%s,5,7),(%s,6,2),(%s,5,3)',(B,B,A))
        sql('select merge_song_shards(%s,%s)',(B,A))
        self.assertEqual(sql('select day,amount from song_shards where user_id=%s order by 1',(A,)),[(5,7),(6,2)])


def main():
    global URI
    if os.environ.get('PIM_TEST_PG_BIN'): binaries=Path(os.environ['PIM_TEST_PG_BIN'])
    else:
        import pgserver
        binaries=Path(pgserver.__file__).parent/'pginstall'/'bin'
    with tempfile.TemporaryDirectory(prefix='pim-settlement-') as folder:
        subprocess.run([str(binaries/'initdb'),'-D',folder,'-A','trust','--no-locale','-E','UTF8'],check=True,capture_output=True)
        port=int(os.environ.get('PIM_TEST_PG_PORT','55462'))
        URI=f'postgresql://{os.environ.get("USER","agent")}@127.0.0.1:{port}/postgres'
        with open(Path(folder)/'server.log','w') as log:
            process=subprocess.Popen([str(binaries/'postgres'),'-D',folder,'-h','127.0.0.1','-p',str(port),'-c','unix_socket_directories=','-c','timezone=UTC'],stdout=log,stderr=log)
            try:
                for _ in range(100):
                    try: sql('select 1');break
                    except psycopg2.OperationalError: time.sleep(.05)
                sql(BOOTSTRAP)
                sql('insert into auth.users values(%s),(%s)',(A,B))
                sql('insert into profiles(id) values(%s),(%s)',(A,B))
                for name in ['20261104090000_claw_pulls.sql','20261106120000_gameplay_reward_payouts.sql','20261207090000_reward_payment_reconciliation.sql']:
                    sql((ROOT/'supabase/migrations'/name).read_text())
                # Ensure the new migration can safely run twice.
                sql((ROOT/'supabase/migrations/20261207090000_reward_payment_reconciliation.sql').read_text())
                for name in ['20261227160000_stripe_orders_completed_status.sql','20261227170000_hobby_box_size.sql','20261227180000_wax_foil_sticks.sql','20261228090000_gen1_mythics.sql','20261228090000_gen1_mythics.sql']:
                    sql((ROOT/'supabase/migrations'/name).read_text())
                # What friend packs and the admin page read, as deployed. Runs twice, like the ones above.
                sql("""alter table auth.users add column if not exists email text, add column if not exists email_confirmed_at timestamptz,
                    add column if not exists is_anonymous boolean default false, add column if not exists created_at timestamptz default now();
                    alter table profiles add column if not exists display_name text, add column if not exists username text;
                    alter table stripe_orders add column if not exists pack_size text, add column if not exists currency text, add column if not exists completed_at timestamptz;""")
                for name in ['20261217160000_player_invites.sql','20261229120000_friend_packs_and_gen1_dashboard.sql','20261229120000_friend_packs_and_gen1_dashboard.sql','20261229180000_score_rewards.sql','20261229180000_score_rewards.sql','20261230040000_random_song_shards.sql','20261230040000_random_song_shards.sql']:
                    sql((ROOT/'supabase/migrations'/name).read_text())
                result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(SettlementTests))
                if not result.wasSuccessful(): raise SystemExit(1)
            finally:
                process.send_signal(signal.SIGINT);process.wait(timeout=10)


if __name__=='__main__': main()
