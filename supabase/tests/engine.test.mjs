// Exercise the actual engine orchestration with stubbed external I/O, not a copy
// of its algorithms. Node 22.6+ with --experimental-strip-types is required.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformWithEsbuild } from 'vite';

const root = new URL('../functions/vault-engine/', import.meta.url);
let source = await fs.readFile(new URL('index.ts', root), 'utf8');
source = source
  .replace(/^import \{ serve \} from "https:[^\n]+;/m, 'const serve = () => {};')
  .replace(/^import \{ createClient \} from "https:[^\n]+;/m, 'const createClient = () => { throw new Error("Unexpected network client"); };')
  .replace(/^import Stripe from "https:[^\n]+;/m, 'class Stripe {}');
source += '\nexport { fuseThree, generateCards, mintReceipt, settleStripe, getDayIndex, getCurrentDay, calendarDay, dailyClaimIndex, rollClawPrize, cardDay, echoFitsPack, isReleased, getRarityRoll, dailyCardId, supplyKey, newestDayFor, ON_SALE, STRIPE_PACK_CONFIG };';
const { code } = await transformWithEsbuild(source, 'engine.ts', { format: 'esm', target: 'node22' });
const temp = new URL(`.engine-test-${crypto.randomUUID()}.mjs`, root);
globalThis.Deno = { env: { get: () => undefined } };
await fs.writeFile(temp, code);
let engine;
try { engine = await import(pathToFileURL(fileURLToPath(temp)).href); }
finally { await fs.unlink(temp); delete globalThis.Deno; }

function database({ failed = false, completed = false, echoes = [], echoChance = 0, owned = [], counters = [] } = {}) {
  const calls = [];
  const cached = { success: true, cards: [{ id: 'existing-card' }] };
  const svc = {
    calls,
    from(table) {
      calls.push(['read', table]);
      const answer = table === 'admin_config'
        ? { data: { config: { echoSystem: { echoChance }, ultraRewardChance: 0 } } }
        : table === 'echo_pool' ? { data: echoes }
        : table === 'vault_collections' ? { data: owned, count: owned.length }
        : table === 'global_supply' ? { data: counters }
        : table === 'profiles' ? { data: { total_pulls: 5 } } : { data: [], count: 0 };
      let page = [0, 999];
      const query = new Proxy({}, { get: (_, key) => {
        // Like the real API: never more than 1000 rows a read.
        if (key === 'range') return (from, to) => { page = [from, Math.min(to, from + 999)]; return query; };
        if (key === 'then') return (resolve) => resolve(Array.isArray(answer.data) ? { ...answer, data: answer.data.slice(page[0], page[1] + 1) } : answer);
        if (key === 'single' || key === 'maybeSingle') return async () => answer;
        if (['insert', 'update', 'delete', 'upsert'].includes(String(key))) {
          return () => { throw new Error(`Non-transactional ${table} write`); };
        }
        return () => query;
      } });
      return query;
    },
    async rpc(name, args) {
      calls.push([name, args]);
      if (name === 'begin_vault_fulfillment') return { data: completed
        ? { status: 'completed', result: cached }
        : { status: 'reserved', key: args.p_key, lease: 'lease', category: args.p_category, size: args.p_size, details: args.p_details } };
      if (name === 'complete_vault_fulfillment') return failed ? { error: { message: 'DB rollback' } }
        : { data: { success: true, verifiedReward: true, cards: args.p_cards.map((c, i) => ({ ...c, id: `card-${i}` })) } };
      if (name === 'release_vault_fulfillment') return { data: null };
      throw new Error(`Non-transactional RPC ${name}`);
    },
  };
  return svc;
}
const spec = { key: 'test', owner: '11111111-1111-4111-8111-111111111111', kind: 'run_reward', category: 'taste', size: 'single', details: { recordId: 'run' } };

test('real pack preparation defers cards, counters and supply to one settlement', async () => {
  const svc = database();
  const result = await engine.mintReceipt(svc, spec, 200);
  assert.equal(result.cards.length, 2, 'Taste single retains its existing two cards');
  assert.ok(result.cards.every((c) => /^\d+-(common|uncommon|rare|legendary|mythic)$/.test(c._supply_key)));
  assert.equal(svc.calls.filter(([n]) => n === 'complete_vault_fulfillment').length, 1);
});

test('actual orchestration releases failed uncommitted work and does not claim success', async () => {
  const svc = database({ failed: true });
  await assert.rejects(engine.mintReceipt(svc, spec, 200), /DB rollback/);
  assert.equal(svc.calls.filter(([n]) => n === 'release_vault_fulfillment').length, 1);
});

test('replaying a completed operation returns stored cards without rerolling', async () => {
  const svc = database({ completed: true });
  assert.deepEqual(await engine.mintReceipt(svc, spec, 200), { success: true, cards: [{ id: 'existing-card' }] });
  assert.equal(svc.calls.length, 1);
});

// ── Echo and Prophecy rules ──
const echo = (id, day, rarity) => ({ id, card_id: `card-${day}`, source_day: day, echo_rarity: rarity, echo_generation: 1 });
const pull = (category, options, today = 200) =>
  engine.mintReceipt(database({ echoChance: 100, ...options }), { ...spec, category }, today).then((r) => r.cards);

test('Prophecy always pays out an unreleased song, never an echo', async () => {
  for (let i = 0; i < 200; i++) {
    const [card] = await pull('prophecy', { echoes: [echo('a', 5, 'legendary')] });
    assert.equal(card.is_echo, false);
    assert.ok(Number(card.card_id.replace('card-', '')) > 200);
  }
});

test('Special Picks refuses echoes below Rare and still takes Rare ones', async () => {
  for (let i = 0; i < 200; i++) {
    const cards = await pull('special_picks', { echoes: [echo('a', 5, 'uncommon'), echo('b', 6, 'common')] });
    assert.ok(cards.every((c) => !c.is_echo && ['rare', 'legendary', 'mythic'].includes(c.rarity)));
  }
  const cards = await pull('special_picks', { echoes: [echo('a', 5, 'rare'), echo('b', 6, 'legendary')] });
  assert.ok(cards.every((c) => c.is_echo));
});

test('an echo of an unreleased song never reaches a pack; released echoes still do', async () => {
  const blocked = await pull('taste', { echoes: [echo('a', 201, 'rare'), echo('b', 365, 'common')] });
  assert.ok(blocked.every((c) => !c.is_echo));
  const allowed = await pull('taste', { echoes: [echo('a', 200, 'uncommon'), echo('b', 1, 'common')] });
  assert.ok(allowed.every((c) => c.is_echo));
});

test('Special Picks listed odds match what is rolled', () => {
  const n = 100000; const seen = {};
  for (let i = 0; i < n; i++) { const { rarity } = engine.getRarityRoll('special_picks'); seen[rarity] = (seen[rarity] || 0) + 1; }
  assert.deepEqual(Object.keys(seen).sort(), ['legendary', 'rare']);
  assert.ok(Math.abs(seen.rare / n - 0.93) < 0.01);
});

test('the claw only lands packs on sale now, and a hobby box is the rarest', () => {
  const n = 300000; const seen = {};
  for (let i = 0; i < n; i++) { const p = engine.rollClawPrize(1, 5); const k = `${p.packType}:${p.size}`; seen[k] = (seen[k] || 0) + 1; }
  assert.deepEqual([...new Set(Object.keys(seen).map((k) => k.split(':')[0]))].sort(), ['bombshell', 'completer', 'elite', 'foil', 'wax']);
  const pct = (k) => (seen[k] / n) * 100;
  assert.ok(Math.abs(pct('elite:single') - 0.7) < 0.15, `elite ${pct('elite:single')}`);
  assert.ok(Math.abs(pct('bombshell:single') - 27.95) < 0.6, `bombshell ${pct('bombshell:single')}`);
  assert.ok(pct('wax:box') < 0.12);
  assert.ok(!Array.from({ length: 50000 }, () => engine.rollClawPrize(0, 5).packType).includes('wax'), 'no wax before Gen 1 is out');
});

// ── The four Gen 0 packs ──
const byDay = (c) => Number(c.card_id.split('-')[1]);
const ownAllBut = (...gaps) => Array.from({ length: 365 }, (_, i) => i + 1).filter((d) => !gaps.includes(d)).map((d) => ({ card_id: `card-${d}` }));
const TIERS = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];

test('every Elite Pack has a Legendary or Mythic, 1 in 10 of them Mythic, and nothing under Rare', async () => {
  let mythic = 0; const n = 6000;
  for (let i = 0; i < n; i++) {
    const cards = await pull('elite', { echoes: [echo('a', 5, 'common')] }, 365);
    assert.equal(cards.length, 3);
    assert.ok(['legendary', 'mythic'].includes(cards[0].rarity));
    assert.ok(cards.every((c) => !c.is_echo && TIERS.indexOf(c.rarity) >= 2));
    if (cards[0].rarity === 'mythic') mythic++;
    assert.ok(!cards.slice(1).some((c) => c.rarity === 'mythic'));
  }
  assert.ok(Math.abs(mythic / n - 0.1) < 0.015, `${mythic / n}`);
});

test('an Elite hit never promises a copy that is gone, even past the first 1000 counters', async () => {
  // 1,460 counters: every Legendary is gone, and every Mythic but day 365's.
  const counters = Array.from({ length: 365 }, (_, i) => i + 1).flatMap((d) => [['common', 1], ['rare', 1], ['legendary', 5], ['mythic', d === 365 ? 0 : 1]]
    .map(([r, supply]) => ({ card_id_rarity: `${d}-${r}`, supply })));
  for (let i = 0; i < 40; i++) {
    const [hit] = await pull('elite', { counters }, 365);
    assert.equal(`${hit.card_id} ${hit.rarity}`, 'card-365 mythic');
  }
});

test('a Set Completer only holds songs the player is missing, never twice', async () => {
  for (let i = 0; i < 300; i++) {
    const cards = await pull('completer', { owned: ownAllBut(4, 90, 91, 200, 365), echoes: [echo('a', 5, 'rare')] }, 365);
    assert.equal(new Set(cards.map(byDay)).size, 3);
    assert.ok(cards.every((c) => [4, 90, 91, 200, 365].includes(byDay(c)) && !c.is_echo));
  }
});

test('with one gap left, a Set Completer fills it and the spare cards are Rare or better', async () => {
  for (let i = 0; i < 100; i++) {
    const cards = await pull('completer', { owned: ownAllBut(77) }, 365);
    assert.equal(byDay(cards[0]), 77);
    assert.equal(cards.length, 3);
    assert.ok(cards.slice(1).every((c) => TIERS.indexOf(c.rarity) >= 2));
  }
});

test('a Set Completer moves to another gap when a copy is gone, and still never repeats', async () => {
  const counters = ['common', 'uncommon', 'rare', 'legendary'].map((r) => ({ card_id_rarity: `4-${r}`, supply: 1000 }));
  for (let i = 0; i < 100; i++) {
    const cards = await pull('completer', { owned: ownAllBut(4, 90, 91, 200), counters }, 365);
    assert.deepEqual(cards.map(byDay).sort((a, b) => a - b), [90, 91, 200]);
  }
});

test('foil odds are the printed ones, whatever the hour, streak or admin boosts', () => {
  const n = 200000; const seen = {};
  const ctx = { streak: 30, collectionSize: 9000, totalPulls: 0, pullsSinceRarePlus: 0, isFirstPack: true, currentHour: 0, currentMinute: 5, currentDayOfWeek: 6, currentVaultDay: 367 };
  const boosts = { rollRates: { foil: [0, 0, 0, 0, 100] }, dropRateOverrides: { foil: [0, 0, 0, 100, 0] }, modifiers: [{ enabled: true, condition: { type: 'streak', threshold: 7 }, effect: { type: 'rate_boost', target: 'rare', value: 5 } }] };
  for (let i = 0; i < n; i++) { const { rarity } = engine.getRarityRoll('foil', ctx, boosts); seen[rarity] = (seen[rarity] || 0) + 1; }
  for (const [r, pct] of [['common', 60], ['uncommon', 25], ['rare', 12], ['legendary', 3]]) assert.ok(Math.abs(seen[r] / n * 100 - pct) < 0.6, `${r} ${seen[r] / n}`);
  assert.equal(seen.mythic, undefined);
});

test('after day 365 a Prophecy reward is any song, not day 365 every time', async () => {
  const days = new Set();
  for (let i = 0; i < 60; i++) days.add(byDay((await pull('prophecy', {}, 365))[0]));
  assert.ok(days.size > 20);
});

test('the shop and the server read the same pack list', async () => {
  assert.equal(await fs.readFile(new URL('packs.json', root), 'utf8'), await fs.readFile(new URL('../../src/data/packs.json', import.meta.url), 'utf8'));
});

test('server prices match the ones in the shop', async () => {
  const packs = JSON.parse(await fs.readFile(new URL('packs.json', root), 'utf8'));
  for (const [category, sizes] of Object.entries(engine.ON_SALE)) for (const size of sizes) {
    const shown = packs[category].tiers.find((t) => t.size === size), charged = engine.STRIPE_PACK_CONFIG[category].tiers[size];
    assert.equal(charged.priceCents, Math.round(shown.priceValue * 100), `${category} ${size}`);
    assert.equal(charged.cardCount, shown.cardCount, `${category} ${size}`);
    assert.ok(charged.priceCents >= 50, 'Stripe takes 50 cents or more');
  }
});

test('score rewards pay 1, 2 and 3 Gen 0 cards, and 93% always has a Rare or better', async () => {
  const good = ['rare', 'legendary', 'mythic'];
  for (let i = 0; i < 150; i++) for (const [step, n] of [['score_clear', 1], ['score_80', 2], ['score_93', 3]]) {
    const cards = await pull(step, { echoes: [echo('a', 5, 'common')] }, 365);
    assert.equal(cards.length, n);
    assert.ok(cards.every((c) => c.card_id.startsWith('card-') && !c.is_echo && c.source === 'score_reward' && c.rarity !== 'mythic'));
    if (step === 'score_93') assert.ok(good.includes(cards[0].rarity));
  }
});

test('a Deluxe chart pays its own song\'s Bombshell', async () => {
  const get = (options) => engine.mintReceipt(database(options), { ...spec, category: 'score_bombshell', details: { recordId: 'run', songId: 'day-288_deluxe' } }, 365);
  for (let i = 0; i < 100; i++) {
    const { cards } = await get({});
    assert.equal(cards.length, 1);
    assert.equal(cards[0].card_id, 'bombshell-288');
    assert.ok(cards[0].fingerprint.includes('288'), cards[0].fingerprint);
  }
  await assert.rejects(engine.mintReceipt(database(), { ...spec, category: 'score_bombshell', details: { songId: 'day-288' } }, 365), /Invalid fulfillment song/);
});

test('Bombshell packs only hold Bombshells', async () => {
  for (const category of ['bombshell', 'bombshell_token']) for (let i = 0; i < 100; i++) {
    const cards = await pull(category, { echoes: [echo('a', 5, 'legendary')] });
    assert.ok(cards.every((c) => !c.is_echo && c.card_id.startsWith('bombshell-')));
  }
});

test('a burned card is traced to its own day', () => {
  assert.equal(engine.cardDay('card-12'), 12);
  assert.equal(engine.cardDay('bombshell-12'), 12);
  assert.ok(Number.isNaN(engine.cardDay('audius-week-12')));
});

// ── The day count keeps going after day 365 ──
const at = (iso) => new Date(iso);

test('daily limits keep counting past day 365 while released songs stay at 365', () => {
  assert.equal(engine.getDayIndex(at('2026-12-31T23:59:59Z')), 365);
  assert.equal(engine.getDayIndex(at('2027-01-01T00:00:00Z')), 366);
  assert.equal(engine.getCurrentDay(at('2027-01-01T00:00:00Z')), 365);
  assert.equal(engine.getCurrentDay(at('2026-12-16T12:00:00Z')), 350);
  assert.equal(engine.calendarDay(365), 365);
  assert.equal(engine.calendarDay(366), 77);
  assert.equal(engine.calendarDay(731), 77);
});

test('a player who claims every day gets a new card every day through the new year', () => {
  let last = 363;
  const cards = [];
  for (let index = 364; index <= 400; index++) {
    const claim = engine.dailyClaimIndex(index, index);
    assert.ok(claim > last, `day index ${index} must not look already claimed`);
    last = claim;
    cards.push(engine.calendarDay(claim));
  }
  assert.deepEqual(cards.slice(0, 5), [364, 365, 77, 15, 4]);
});

test('claims accept a day either side of UTC and browsers still on the old site, nothing else', () => {
  assert.equal(engine.dailyClaimIndex(365, 366), 365, 'evening of Dec 31 in Tucson can still claim day 365');
  assert.equal(engine.dailyClaimIndex(367, 366), 367);
  assert.equal(engine.dailyClaimIndex(365, 380), 380, 'the old site is stuck sending 365');
  for (const [asked, index] of [[300, 350], [352, 350], [1, 370], ['x', 350], [349.5, 350], [0, 1]]) {
    assert.throws(() => engine.dailyClaimIndex(asked, index), /too far/);
  }
});

const { getGen1Day } = await import(new URL('gameLogic.ts', root).href);

// ── Gen 1 is its own card set on the same 365 songs ──
test('the free card turns into a Gen 1 card the day after day 365, and stays Gen 0 until then', () => {
  assert.equal(engine.dailyCardId(350), 'card-350');
  assert.equal(engine.dailyCardId(365), 'card-365');
  assert.equal(engine.dailyCardId(366), 'genone-77', 'Friday, Jan 1');
  assert.deepEqual([369, 370, 371, 372].map(engine.dailyCardId), ['genone-1', 'genone-157', 'genone-59', 'genone-13'], 'Reboot, Monday to Thursday');
  assert.equal(new Set(Array.from({ length: 365 }, (_, i) => engine.dailyCardId(366 + i))).size, 365, 'every song once in the year');
  assert.equal(engine.dailyCardId(731), 'genone-77');
  assert.equal(getGen1Day(365), 0);
  assert.equal(getGen1Day(366), 1);
  assert.equal(getGen1Day(900), 365);
});

test('nobody gets a Gen 1 card before launch, wherever they are', () => {
  assert.throws(() => engine.dailyClaimIndex(366, 365), /not out yet/);
  assert.equal(engine.dailyClaimIndex(366, 366), 366);
});

test('Gen 1 print runs never touch Gen 0 ones; Gen 0 and Bombshell keys are unchanged', () => {
  assert.equal(engine.supplyKey('card-12', 'rare'), '12-rare');
  assert.equal(engine.supplyKey('bombshell-12', 'rare'), '12-rare');
  assert.equal(engine.supplyKey('genone-12', 'rare'), 'genone-12-rare');
  assert.equal(engine.supplyKey('aud-abc', 'rare', 350), '350-rare', 'upgrades of other cards fall back as before');
  assert.equal(engine.cardDay('genone-12'), 12);
});

test('a burned Gen 1 card is gone for good: it never comes back in a pack', async (t) => {
  const e = { ...echo('a', 4, 'rare'), card_id: 'genone-4', source_card_id: 'genone-4' };
  t.mock.timers.enable({ apis: ['Date'], now: at('2027-02-03T12:00:00Z') });
  assert.ok((await pull('taste', { echoes: [e] }, 365)).every((c) => !c.is_echo && !c.card_id.startsWith('genone')));
});

test('packs on sale after launch still hold Gen 0 cards', async () => {
  for (let i = 0; i < 50; i++) {
    for (const c of await pull('taste', { echoChance: 0 }, 365)) assert.match(c.card_id, /^card-\d+$/);
  }
});

test('every one of the 365 Gen 1 cards is out from launch', () => {
  const out = (id, gen1Day) => engine.isReleased(engine.cardDay(id), engine.newestDayFor(id, 365, gen1Day));
  assert.equal(out('genone-77', 0), false);
  assert.equal(out('genone-77', 1), true);
  assert.equal(out('genone-1', 0), false);
  assert.equal(out('genone-1', 1), true, 'its story day is later, its card is not');
  assert.equal(engine.newestDayFor('card-1', 365, 34), 365, 'Gen 0 is unchanged');
});

test('the site and the server share one schedule, and it matches the episodes', async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [new URL('../../scripts/gen1_schedule.mjs', import.meta.url).pathname, '--check']);
});

// ── Gen 1 runs and weekly songs ──
const g1 = await import(new URL('gameLogic.ts', root).href);

test('Gen 1 runs are fixed, and a number is never made up', () => {
  assert.deepEqual(g1.GEN1_SUPPLY, { common: 1000, uncommon: 400, rare: 200, legendary: 50, mythic: 0 });
  assert.equal(g1.gen1Edition(7), 7);
  for (const bad of [-1, 0, null, undefined]) assert.throws(() => g1.gen1Edition(bad));
});

test('a weekly song can be claimed in its own week, once it is out, and only if there is one', () => {
  assert.throws(() => g1.assertWeeklyOpen(1, 0), /not out yet/);
  for (const day of [1, 4, 7, 8]) assert.equal(g1.assertWeeklyOpen(1, day), 1);
  assert.throws(() => g1.assertWeeklyOpen(1, 9), /its own week/);
  assert.equal(g1.assertWeeklyOpen(2, 7), 2, 'already Friday further east');
  assert.throws(() => g1.assertWeeklyOpen(2, 6), /its own week/);
  assert.throws(() => g1.assertWeeklyOpen(30, 204), /no new song/);
  for (const bad of [undefined, 0, 1.5, 'x']) assert.throws(() => g1.assertWeeklyOpen(bad, 1), /no new song/);
});

test('a weekly song counts from its Friday, and its card is never mistaken for one of the 365', () => {
  assert.equal(g1.weeklyCardId(1), 'genone-901');
  const out = (id, d) => engine.isReleased(engine.cardDay(id), engine.newestDayFor(id, 365, d));
  assert.equal(out('genone-901', 1), true);
  assert.equal(out('genone-902', 7), false);
  assert.equal(out('genone-902', 8), true);
  assert.equal(engine.supplyKey('genone-901', 'rare'), 'genone-901-rare');
});

// ── Wax packs ──
test('a wax pack holds all 365 from day one, plus the new songs released so far', () => {
  assert.throws(() => g1.drawWax(5, 0, new Map()), /not out yet/);
  assert.deepEqual(g1.waxCardIds(0), []);
  assert.equal(g1.waxCardIds(1)[0], 'genone-901');
  assert.equal(g1.waxCardIds(1).length, 366);
  assert.equal(g1.waxCardIds(7).length, 366);
  assert.equal(g1.waxCardIds(8).length, 367, 'week 2 brings its new song');
  assert.equal(g1.drawWax(g1.BOX_CARDS, 1, new Map()).length, 120);
  assert.equal(new Set(g1.waxCardIds(365)).size, 369, 'all 365 songs and the four announced new ones');
});

test('wax odds are what is left, and a pack never holds a copy that is gone', () => {
  const tally = {};
  for (let i = 0; i < 20000; i++) for (const c of g1.drawWax(5, 7, new Map())) tally[c.rarity] = (tally[c.rarity] || 0) + 1;
  const share = (r) => tally[r] / 100000 * 100;
  assert.ok(Math.abs(share('common') - 60.6) < 1 && Math.abs(share('legendary') - 3.03) < 0.4, JSON.stringify(tally));
  assert.equal(tally.mythic, undefined);

  // Day 1 with everything gone but five Legendary copies: the pack is exactly those five.
  const gone = new Map(g1.waxCardIds(1).flatMap((id) => ['common', 'uncommon', 'rare', 'legendary'].map((r) => [`${id}-${r}`, g1.GEN1_SUPPLY[r]])));
  gone.set('genone-901-legendary', 45);
  const last = g1.drawWax(5, 1, gone);
  assert.ok(last.every((c) => c.card_id === 'genone-901' && c.rarity === 'legendary'));
  gone.set('genone-901-legendary', 46);
  assert.throws(() => g1.drawWax(5, 1, gone), /not enough/);
});

const mythicCounters = (...ids) => new Map(ids.flatMap((id) => Object.entries(g1.MYTHIC_FINISHES).map(([f, { from }]) => [g1.mythicKey(id, f), from])));

test('Mythics turn up in about 1 wax pack in 33, and the finish says where it came from', () => {
  const pack = () => g1.drawWax(5, 1, new Map());
  let paid = 0, free = 0;
  for (let i = 0; i < 40000; i++) {
    const a = g1.addMythics(pack(), ['genone-901', 'genone-205'], mythicCounters('genone-901', 'genone-205'), { free: false, box: false });
    assert.equal(a.length, 5);
    for (const c of a) if (c.rarity === 'mythic') { paid++; assert.equal(c.finish, 'wax'); }
    if (i % 4) continue;
    for (const c of g1.addMythics(pack(), ['genone-901'], mythicCounters('genone-901'), { free: true, box: false })) if (c.rarity === 'mythic') { free++; assert.equal(c.finish, 'free'); }
  }
  assert.ok(Math.abs(paid / 40000 - 1 / 33) < 0.004, `${paid}`);
  assert.ok(Math.abs(free / 10000 - 1 / 33) < 0.008, `${free}`);
});

test('a hobby box holds 24 packs worth of tries and 1 in 10 at Hobby Gold, never more copies than are left', () => {
  let gold = 0, any = 0;
  for (let i = 0; i < 3000; i++) {
    const cards = g1.addMythics(g1.drawWax(120, 1, new Map()), ['genone-901'], mythicCounters('genone-901'), { free: false, box: true });
    assert.equal(cards.length, 120);
    if (cards.some((c) => c.finish === 'gold')) gold++;
    if (cards.some((c) => c.finish === 'wax')) any++;
  }
  assert.ok(Math.abs(gold / 3000 - 0.1) < 0.025, `${gold}`);
  assert.ok(Math.abs(any / 3000 - (1 - (32 / 33) ** 24)) < 0.04, `${any}`);
  // Always lucky: the ten Wax Reflectors run out, then packs go back to normal cards.
  const left = mythicCounters('genone-901');
  const all = g1.addMythics(g1.drawWax(120, 1, new Map()), ['genone-901'], left, { free: false, box: true }, () => 0);
  assert.equal(all.filter((c) => c.finish === 'wax').length, 10);
  assert.equal(left.get('mythic-genone-901-wax'), 85);
});

test('no counter, no Mythic: a Dedicated-only song or a missing migration changes nothing', () => {
  assert.equal(g1.drawMythic(['genone-9'], 'wax', new Map()), null);
  const cards = g1.drawWax(5, 1, new Map());
  assert.deepEqual(g1.addMythics(cards, [], new Map(), { free: false, box: false }, () => 0), cards);
});

test('a Box Topper is a new song up to four weeks early, ten of each', () => {
  assert.deepEqual(g1.topperCardIds(0), []);
  assert.deepEqual(g1.topperCardIds(1), ['genone-802', 'genone-803', 'genone-804']);
  assert.deepEqual(g1.topperCardIds(8), ['genone-803', 'genone-804'], 'week 2 is out, so it is not early any more');
  assert.equal(g1.toppersLeft(1, new Map([['genone-802-legendary', 4]])), 26);
  assert.equal(g1.gen1Run('genone-802', 'legendary'), 10);
  assert.equal(g1.gen1Run('genone-802', 'common'), 0);
  assert.equal(g1.gen1Run('genone-902', 'legendary'), 50, 'its regular card keeps its own run');
  const soldOut = new Map(['802', '803', '804'].map((n) => [`genone-${n}-legendary`, 10]));
  soldOut.set('genone-803-legendary', 9);
  assert.equal(g1.drawTopper(1, soldOut).card_id, 'genone-803');
  soldOut.set('genone-803-legendary', 10);
  assert.throws(() => g1.drawTopper(1, soldOut), /sold out/);
  assert.equal(engine.isReleased(802, engine.newestDayFor('genone-802', 365, 1)), true);
});

test('the claw holds wax packs once Gen 1 is out, and a hobby box about 1 pull in 2,000', () => {
  const roll = (n, gen1Day, boxes) => { const seen = {}; for (let i = 0; i < n; i++) { const p = engine.rollClawPrize(gen1Day, boxes); if (p.packType === 'wax') seen[p.size] = (seen[p.size] || 0) + 1; } return seen; };
  assert.deepEqual(roll(50000, 0, 30), {});
  assert.equal(roll(200000, 1, 0).box, undefined, 'no box without a Box Topper to put in it');
  const n = 1000000, seen = roll(n, 1, 30);
  assert.ok(seen.box > n / 2600 && seen.box < n / 1600, `1 in ${Math.round(n / seen.box)}`);
  assert.ok(Math.abs(seen.single / n - 0.0699) < 0.004, `${seen.single / n}`);
});

test('a weekly song pays once it is out, the same reward for Standard and Deluxe', () => {
  assert.equal(g1.weeklyRewardSong('audius-timezone-kisses_deluxe', 1), 'audius-timezone-kisses');
  assert.equal(g1.weeklyRewardSong('audius-timezone-kisses', 40), 'audius-timezone-kisses');
  assert.throws(() => g1.weeklyRewardSong('audius-timezone-kisses', 0), /not out yet/);
  assert.throws(() => g1.weeklyRewardSong('audius-christ-conciousness', 7), /not out yet/);
  assert.equal(g1.weeklyRewardSong('audius-christ-conciousness', 8), 'audius-christ-conciousness');
  assert.throws(() => g1.weeklyRewardSong('audius-success', 40), /no Gen 1 reward/);
  assert.throws(() => g1.weeklyRewardSong('day-012', 40), /no Gen 1 reward/);
});

test('the weekly reward is one Gen 1 card', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 2) });
  const cards = await pull('score_gen1', {}, 365);
  assert.equal(cards.length, 1);
  assert.match(cards[0].card_id, /^genone-/);
  assert.notEqual(cards[0].rarity, 'mythic');
});

// ── Fusing three copies ──
/** Just enough of a table store to follow cards in and out of a collection. */
function fuseDb({ cards, supply = {}, insertFails = false, lostOnDelete = 0 }) {
  const state = { cards: [...cards], supply: { ...supply } };
  const svc = {
    state,
    from(table) {
      let op = 'select', rows, key; const ids = [];
      const run = () => {
        if (table === 'global_supply') return { data: key in state.supply ? { supply: state.supply[key] } : null };
        if (op === 'insert') {
          const list = [].concat(rows);
          if (insertFails && list[0].source === 'fusion') return { data: null, error: { message: 'boom' } };
          state.cards.push(...list);
          return { data: Array.isArray(rows) ? list : { id: 'fused', ...rows } };
        }
        const hit = state.cards.filter((c) => ids.includes(c.id)).slice(op === 'delete' ? lostOnDelete : 0);
        if (op === 'delete') state.cards = state.cards.filter((c) => !hit.includes(c));
        return { data: hit };
      };
      const q = {
        select: () => q, delete: () => { op = 'delete'; return q; }, insert: (r) => { op = 'insert'; rows = r; return q; },
        in: (_, v) => { ids.push(...v); return q; }, eq: (c, v) => { if (c === 'card_id_rarity') key = v; return q; },
        single: async () => run(), maybeSingle: async () => run(), then: (ok) => ok(run()),
      };
      return q;
    },
    async rpc(_, { p_card_id_rarity: k, p_max_supply: max }) {
      if ((state.supply[k] ?? 0) >= max) return { data: -1 };
      return { data: (state.supply[k] = (state.supply[k] ?? 0) + 1) };
    },
  };
  return svc;
}
const three = (over = {}) => ['a', 'b', 'c'].map((id) => ({ id, card_id: 'card-364', rarity: 'common', source: 'pack_foil', ...over }));
const ids = ['a', 'b', 'c'];

test('fusing three commons spends them and makes one uncommon', async () => {
  const svc = fuseDb({ cards: three() });
  const { card: made, from } = await engine.fuseThree(svc, 'u', ids, 365);
  assert.equal(from, 'common');
  assert.deepEqual([made.rarity, made.edition, made.max_supply], ['uncommon', 1, 100]);
  assert.equal(svc.state.cards.length, 1);
});

test('a sold-out tier says so and never touches the three cards', async () => {
  const svc = fuseDb({ cards: three(), supply: { '364-uncommon': 100 } });
  await assert.rejects(engine.fuseThree(svc, 'u', ids, 365), /uncommon version of this card is sold out: all 100/);
  assert.deepEqual(svc.state.cards, three());
});

test('a fusion that fails part way gives every card back', async () => {
  for (const fault of [{ insertFails: true }, { lostOnDelete: 1 }]) {
    const svc = fuseDb({ cards: three(), ...fault });
    await assert.rejects(engine.fuseThree(svc, 'u', ids, 365));
    assert.deepEqual(svc.state.cards.map((c) => c.id).sort(), ids);
  }
});

test('shard cards, mixed cards, repeats and top-tier cards are refused', async () => {
  const mixed = three(); mixed[2].rarity = 'rare';
  for (const cards of [three({ source: 'shards' }), mixed, three({ rarity: 'legendary' })]) {
    const svc = fuseDb({ cards });
    await assert.rejects(engine.fuseThree(svc, 'u', ids, 365));
    assert.equal(svc.state.cards.length, 3);
  }
  await assert.rejects(engine.fuseThree(fuseDb({ cards: three() }), 'u', ['a', 'a', 'a'], 365), /exactly 3/);
});
