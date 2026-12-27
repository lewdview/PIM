/**
 * packStock.ts: how many cards and packs are left, worked out from the real copy counters.
 *
 * All packs of a generation open from the same cards, so "packs left" for one pack is how many could
 * still be opened if nobody bought any other. The rules match vault-engine: Gen 0 runs come from
 * getSupplyCap, Gen 1 runs from GEN1_SUPPLY, and a wax pack holds every Gen 1 card but the weekly songs still to come.
 */
import { supabase } from '../services/supabaseClient';
import { GEN1_SCHEDULE } from '../data/gen1Schedule';
import { GEN1_SUPPLY, TOPPER_RUN, boxToppers, weeklyCardId, weeklySongOf } from './gen1';
import { getSupplyCap, type Rarity } from '../utils/rarity';
import { GEN1_LAUNCH, getCurrentDay } from '../utils/dayCalc';

const TIERS: Rarity[] = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];
export type Count = Record<Rarity, { left: number; run: number }>;
export type Minted = Map<string, number>;

/** Copies already out, by counter (`12-rare`, `genone-12-rare`). Read in pages: the API stops at 1000 rows. */
export async function fetchMinted(): Promise<Minted> {
  const minted: Minted = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('global_supply').select('card_id_rarity, supply').order('card_id_rarity').range(from, from + 999);
    if (error) throw error;
    for (const row of data ?? []) minted.set(row.card_id_rarity, row.supply);
    if ((data ?? []).length < 1000) return minted;
  }
}

function count(keys: { prefix: string; run: (r: Rarity) => number }[], minted: Minted): Count {
  return Object.fromEntries(TIERS.map((r) => {
    let left = 0, run = 0;
    for (const k of keys) {
      const cap = k.run(r);
      run += cap;
      left += Math.max(0, cap - (minted.get(`${k.prefix}-${r}`) ?? 0));
    }
    return [r, { left, run }];
  })) as Count;
}

/** Same roll as getCardMood in vault-engine/gameLogic.ts, which decides what Light and Dark packs hold. */
export function packMood(day: number): 'light' | 'dark' {
  const seed = ((day * 7919 + 31337) * 16807) % 2147483647;
  return (seed - 1) / 2147483646 > 0.5 ? 'light' : 'dark';
}

/** Gen 0 cards left among the songs that are out, optionally only one mood. */
export function gen0Stock(minted: Minted, mood?: 'light' | 'dark', today = getCurrentDay()): Count {
  const days = Array.from({ length: today }, (_, i) => i + 1).filter((d) => !mood || packMood(d) === mood);
  return count(days.map((d) => ({ prefix: String(d), run: (r) => getSupplyCap(r, d, today) })), minted);
}

/** The server's Gen 1 day. It turns over at 00:00 UTC (5 PM in Tucson), and it decides what a pack holds. */
export const packDay = (now = Date.now()) => Math.min(365, Math.max(0, Math.floor((now - GEN1_LAUNCH) / 86_400_000) + 1));

/** The cards a wax pack can hold today: all 365 from launch, plus each week's new song once it's out. Keep in step with waxCardIds in vault-engine/gameLogic.ts. */
export function waxCardIds(day = packDay()): string[] {
  if (day < 1) return [];
  const weeks = Array.from({ length: Math.floor((day - 1) / 7) + 1 }, (_, i) => weeklyCardId(i + 1)).filter((id) => weeklySongOf(id));
  return [...weeks, ...GEN1_SCHEDULE.map((d) => `genone-${d}`)];
}

export const gen1Stock = (minted: Minted, day = packDay()): Count =>
  count(waxCardIds(day).map((prefix) => ({ prefix, run: (r) => GEN1_SUPPLY[r] })), minted);

/** Early new songs that hobby boxes can hold right now, and how many of each are left. One goes in every box. */
export const toppersLeft = (minted: Minted, day = packDay()) =>
  boxToppers(day).map((t) => ({ ...t, left: Math.max(0, TOPPER_RUN - (minted.get(`${t.id}-legendary`) ?? 0)) }));

export const cardsLeft = (stock: Count, tiers = TIERS) => tiers.reduce((n, r) => n + stock[r].left, 0);

/** Packs of this kind that the cards left could still fill. */
export function packsLeft(category: string, cardCount: number, minted: Minted): number {
  if (category === 'wax') return Math.floor(cardsLeft(gen1Stock(minted)) / cardCount);
  const stock = gen0Stock(minted, category === 'light' || category === 'dark' ? category : undefined);
  return Math.floor(cardsLeft(stock, category === 'special_picks' ? ['rare', 'legendary', 'mythic'] : TIERS) / cardCount);
}
