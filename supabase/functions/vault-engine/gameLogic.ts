import packData from "./packs.json" with { type: "json" };
import { GEN1_SCHEDULE, GEN1_WEEKLY } from "./gen1Schedule.ts";

export type Rarity = 'common' | 'uncommon' | 'rare' | 'legendary' | 'mythic';
export type ProofType = 'proof_of_first' | 'heard_first' | null;


export interface ModifierContext {
  streak: number;
  collectionSize: number;
  totalPulls: number;
  pullsSinceRarePlus: number;
  isFirstPack: boolean;
  currentHour: number;
  currentMinute: number;
  currentDayOfWeek: number;  // 0=Sunday, 6=Saturday
  currentVaultDay: number;   // day index, keeps counting past 365
}

export function isModifierActive(mod: any, ctx: ModifierContext): boolean {
  if (!mod.enabled) return false;

  const c = mod.condition;

  switch (c.type) {
    case 'streak':
      return ctx.streak >= c.threshold;

    case 'collection_size':
      return ctx.collectionSize >= c.threshold;

    case 'time_of_day': {
      if (!c.timeStart || !c.timeEnd) return false;
      const [sh, sm] = c.timeStart.split(':').map(Number);
      const [eh, em] = c.timeEnd.split(':').map(Number);
      const startMin = sh * 60 + sm;
      const endMin = eh * 60 + em;
      const nowMin = ctx.currentHour * 60 + ctx.currentMinute;
      if (startMin <= endMin) {
        return nowMin >= startMin && nowMin < endMin;
      } else {
        return nowMin >= startMin || nowMin < endMin;
      }
    }

    case 'rarity_drought':
      return ctx.pullsSinceRarePlus >= c.threshold;

    case 'first_pack':
      return ctx.isFirstPack;

    case 'milestone':
      return ctx.collectionSize >= c.threshold;

    case 'day_range': {
      // threshold === 6 → weekend mode (Saturday=6 or Sunday=0)
      if (c.threshold === 6) {
        return ctx.currentDayOfWeek === 0 || ctx.currentDayOfWeek === 6;
      }
      // threshold === 7 → lucky 7s (vault days ending in 7)
      if (c.threshold === 7) {
        return ctx.currentVaultDay % 10 === 7;
      }
      // Generic: match if vault day is divisible by threshold
      if (c.threshold > 0) {
        return ctx.currentVaultDay % c.threshold === 0;
      }
      return false;
    }

    default:
      return false;
  }
}

export function applyActiveModifiers(
  baseRates: number[],
  packCategory: string,
  ctx: ModifierContext,
  adminConfig: any
): { adjustedRates: number[]; guaranteedFloor: Rarity | null; bonusCards: number; tokenMultiplier: number } {
  if (!adminConfig || !adminConfig.modifiers) return { adjustedRates: baseRates, guaranteedFloor: null, bonusCards: 0, tokenMultiplier: 1 };
  
  const rates = [...baseRates];
  let guaranteedFloor: Rarity | null = null;
  let bonusCards = 0;
  let tokenMultiplier = 1;

  const RARITY_INDEX: Record<Rarity, number> = {
    common: 0, uncommon: 1, rare: 2, legendary: 3, mythic: 4,
  };

  for (const mod of adminConfig.modifiers) {
    if (!isModifierActive(mod, ctx)) continue;
    if (mod.effect.packFilter && mod.effect.packFilter !== packCategory) continue;

    switch (mod.effect.type) {
      case 'rate_boost': {
        if (mod.effect.target) {
          const idx = RARITY_INDEX[mod.effect.target as Rarity];
          if (idx !== undefined && idx < rates.length) {
            rates[idx] *= mod.effect.value;
          }
          for (let i = idx + 1; i < rates.length; i++) {
            rates[i] *= mod.effect.value;
          }
        }
        break;
      }

      case 'rate_nerf': {
        if (mod.effect.target) {
          const idx = RARITY_INDEX[mod.effect.target as Rarity];
          if (idx !== undefined && idx < rates.length) {
            rates[idx] /= mod.effect.value;
          }
        }
        break;
      }

      case 'guaranteed_floor': {
        if (mod.effect.target) {
          if (!guaranteedFloor || RARITY_INDEX[mod.effect.target as Rarity] > RARITY_INDEX[guaranteedFloor]) {
            guaranteedFloor = mod.effect.target as Rarity;
          }
        }
        break;
      }

      case 'bonus_card': {
        bonusCards += mod.effect.value;
        break;
      }

      case 'token_multiplier': {
        tokenMultiplier *= mod.effect.value;
        break;
      }
    }
  }

  const sum = rates.reduce((a, b) => a + b, 0);
  if (sum > 0 && sum !== 100) {
    const scale = 100 / sum;
    for (let i = 0; i < rates.length; i++) {
      rates[i] = Math.round(rates[i] * scale * 100) / 100;
    }
  }

  return { adjustedRates: rates, guaranteedFloor, bonusCards, tokenMultiplier };
}

const RARITY_ORDER: Rarity[] = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];

/** Degrade a rarity by N tiers (clamped to Common floor). Used by echo system. */
export function degradeRarity(rarity: Rarity, steps: number = 1): Rarity {
  const idx = RARITY_ORDER.indexOf(rarity);
  const degraded = Math.max(0, idx - steps);
  return RARITY_ORDER[degraded];
}

/** Upgrade a rarity by 1 tier (clamped to Legendary — Mythic cannot be upgraded to). */
export function upgradeRarity(rarity: Rarity): Rarity {
  const idx = RARITY_ORDER.indexOf(rarity);
  const upgraded = Math.min(3, idx + 1); // 3 = legendary index, max upgrade target
  return RARITY_ORDER[upgraded];
}

// ═══════════════════════════════════════════════════════════════
// V2 BURN VALUES (rebalanced for deflation)
// ═══════════════════════════════════════════════════════════════

export const RARITY_CONFIG: Record<Rarity, number> = {
  common: 3,
  uncommon: 10,
  rare: 30,
  legendary: 80,
  mythic: 200,
};

// ═══════════════════════════════════════════════════════════════
// ECHO SYSTEM V2 — Generational Decay
// ═══════════════════════════════════════════════════════════════

/** Get echo spawn chance based on generation (replaces flat 50%). */
export function getEchoSpawnChance(generation: number, adminConfig?: any): number {
  // Gen 3+ = terminal destruction, no further echo
  if (generation >= 3) return 0;

  // Admin multiplier override
  const multiplier = adminConfig?.echoSpawnMultiplier ?? 1;

  // Check if adminConfig has custom rates per generation
  if (adminConfig?.echoSpawnRates) {
    const customRate = adminConfig.echoSpawnRates[`gen${generation}`];
    if (typeof customRate === 'number') {
      return Math.min(100, customRate * multiplier);
    }
  }

  const BASE_RATES: Record<number, number> = {
    0: 25,  // Gen 0 → 25% chance to spawn Gen 1 echo
    1: 15,  // Gen 1 → 15% chance to spawn Gen 2 echo
    2: 8,   // Gen 2 → 8% chance to spawn Gen 3 echo
  };

  const baseRate = BASE_RATES[generation] ?? 0;
  return Math.min(100, baseRate * multiplier);
}

/** Echo burn bonus: +15% token yield when burning an echo. */
export const ECHO_BURN_BONUS = 0.15;

/** Get effective burn yield with echo bonus applied. */
export function getEffectiveBurnYield(
  rarity: Rarity,
  isEcho: boolean,
  dailyBurns: number,
  adminConfig?: any
): number {
  let baseVal = RARITY_CONFIG[rarity] || 3;

  // Echo burn bonus (+15%)
  if (isEcho) {
    baseVal = Math.ceil(baseVal * (1 + ECHO_BURN_BONUS));
  }

  // Admin token yield multiplier (RC1 control)
  const yieldMultiplier = adminConfig?.tokenYieldMultiplier ?? 1;
  baseVal = Math.ceil(baseVal * yieldMultiplier);

  // Anti-grind friction
  if (dailyBurns >= 30) {
    baseVal = Math.ceil(baseVal * 0.6); // -40% yield
  } else if (dailyBurns >= 20) {
    baseVal = Math.ceil(baseVal * 0.8); // -20% yield
  }

  return Math.max(1, baseVal); // Always earn at least 1
}

// ═══════════════════════════════════════════════════════════════
// PITY COUNTER — Guaranteed Rare+ every 25 pulls
// ═══════════════════════════════════════════════════════════════

export const PITY_THRESHOLD = 25;

/** Check if pity should trigger and return a guaranteed floor. */
export function getPityFloor(pullsSinceRarePlus: number): Rarity | null {
  if (pullsSinceRarePlus >= PITY_THRESHOLD) {
    return 'rare';
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════
// DAY CALCULATION
// ═══════════════════════════════════════════════════════════════

const EPOCH = new Date('2026-01-01T00:00:00Z');
/** Last day of the Gen 0 song calendar. */
export const LAST_DAY = 365;

/** Days since launch, and it never stops: Jan 1 2027 is 366. Use it for anything that resets daily. */
export function getDayIndex(now = new Date()): number {
  return Math.max(1, Math.floor((now.getTime() - EPOCH.getTime()) / (1000 * 60 * 60 * 24)) + 1);
}

/** Newest Gen 0 day that is out. Stays at 365 once the year is done. Use it for what's released. */
export function getCurrentDay(now = new Date()): number {
  return Math.min(LAST_DAY, getDayIndex(now));
}

/** Which day's card a day index hands out: after 365 the songs follow the Gen 1 story. */
export function calendarDay(index: number): number {
  return index <= LAST_DAY ? index : GEN1_SCHEDULE[(index - LAST_DAY - 1) % LAST_DAY];
}

/**
 * Turn the day a player asks for into the day index being claimed. Players can be a day either
 * side of the server's UTC date. A browser still running the old site keeps sending 365 after
 * the year ends, which means "today".
 */
export function dailyClaimIndex(requested: unknown, index: number): number {
  const asked = Number(requested);
  // Gen 1 opens for everyone at the same moment, so nobody claims its first card a day early.
  if (asked > LAST_DAY && index <= LAST_DAY) throw new Error('Gen 1 is not out yet');
  if (Number.isInteger(asked) && asked >= 1 && Math.abs(asked - index) <= 1) return asked;
  if (index > LAST_DAY && asked === LAST_DAY) return index;
  throw new Error(`Day ${requested} is too far from server day ${index}`);
}

// Deterministic seeded RNG to match frontend trait derivation
function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807 + 0) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function getCardMood(dayNum: number): 'light' | 'dark' {
  const rng = seededRandom(dayNum * 7919 + 31337);
  return rng() > 0.5 ? 'light' : 'dark';
}

/** Prophecy sells an unreleased song, so it can only be sold while one is left. */
export function prophecyAvailable(today: number): boolean {
  return today < LAST_DAY;
}

/** A song is out once its day has arrived. */
export function isReleased(day: number, today: number): boolean {
  return Number.isFinite(day) && day >= 1 && day <= today;
}

const NO_ECHO_PACKS = ['free', 'prophecy', 'bombshell', 'bombshell_token'];

/** How many Gen 1 days are out: 0 until the Gen 0 year ends, then 1, 2, 3 ... up to 365. */
export function getGen1Day(index = getDayIndex()): number {
  return Math.min(LAST_DAY, Math.max(0, index - LAST_DAY));
}

/**
 * Gen 1 cards are `genone-12`. They share song days with Gen 0 but are a separate card set.
 * Spelled out because a lot of code reads the day as the first number in an id.
 */
export function isGen1Card(cardId: unknown): boolean {
  return /^genone-\d{1,3}$/.test(String(cardId ?? ''));
}

/** The free card a day index hands out: Gen 0 for the first year, then the same songs in Gen 1, in story order. */
export function dailyCardId(claimIndex: number): string {
  return `${claimIndex > LAST_DAY ? 'genone' : 'card'}-${calendarDay(claimIndex)}`;
}

/** Where a card's print run is counted. Gen 0 and Bombshells share `12-rare`; Gen 1 has its own `genone-12-rare`. */
export function supplyKey(cardId: unknown, rarity: string, fallbackDay = NaN): string {
  if (isGen1Card(cardId)) return `${cardId}-${rarity}`;
  return `${cardDay(cardId) || fallbackDay}-${rarity}`;
}

/**
 * The newest day out, as seen from this card, so that `newest - day` is the card's age in its own set.
 * The 365 Gen 1 cards all come out together at launch; a weekly new song counts from its Friday.
 */
export function newestDayFor(cardId: unknown, today: number, gen1Day = getGen1Day()): number {
  if (!isGen1Card(cardId)) return today;
  const day = cardDay(cardId);
  if (isTopperDay(day)) return gen1Day > 0 ? day : 0; // out early, that's the point
  return day + gen1Day - (day > WEEKLY_BASE ? (day - WEEKLY_BASE - 1) * 7 + 1 : 1);
}

// ── Weekly new songs ──
// A week's new song isn't one of the 365, so its card uses a number past them: week 1 is `genone-901`.
const WEEKLY_BASE = 900;
export const weeklyCardId = (week: number) => `genone-${WEEKLY_BASE + week}`;
// A hobby box's Box Topper is a coming week's new song, early. Ten of each, numbered on their own: week 2 is `genone-802`.
const TOPPER_BASE = 800;
export const TOPPER_RUN = 10;
export const topperCardId = (week: number) => `genone-${TOPPER_BASE + week}`;
const isTopperDay = (day: number) => day > TOPPER_BASE && day < WEEKLY_BASE;

/**
 * Check that a week's new song can be claimed now: from its Friday until the next one. A day either
 * side counts, since players can be ahead of or behind the server's UTC date. Nothing before launch.
 */
export function assertWeeklyOpen(week: unknown, gen1Day = getGen1Day()): number {
  const w = Number(week);
  if (gen1Day < 1) throw new Error('Gen 1 is not out yet');
  if (!Number.isInteger(w) || !GEN1_WEEKLY[w]) throw new Error('There is no new song for that week');
  const open = [gen1Day - 1, gen1Day, gen1Day + 1].some((d) => Math.floor((d - 1) / 7) + 1 === w);
  if (!open) throw new Error('That song can only be claimed during its own week');
  return w;
}

// ── Gen 1 print runs ──
// Fixed for good, unlike Gen 0 runs, which grow with age. Legendary is ten pieces, five of each: copy 7
// is piece 7, copy 17 is piece 7 again. Mythics have their own numbers, below, so no roll or upgrade can make one.
export const GEN1_SUPPLY: Record<string, number> = { common: 1000, uncommon: 400, rare: 200, legendary: 50, mythic: 0 };

// ── Gen 1 wax packs ──
// All 365 cards are in packs from the first day of Gen 1. Only the weekly new songs wait for their Friday.
// A pack holds real copies: every unclaimed copy in the pool is equally likely. So the
// odds are simply what's left, nothing is ever swapped for a lower rarity, and the last pack sells the last cards.
export const WAX_CARDS = 5;
export const BOX_CARDS = 24 * WAX_CARDS;

/** Every Gen 1 card a pack can hold on this Gen 1 day: the 365, plus the new songs released so far. */
export function waxCardIds(gen1Day = getGen1Day()): string[] {
  if (gen1Day < 1) return [];
  const weeks = Array.from({ length: Math.floor((gen1Day - 1) / 7) + 1 }, (_, i) => i + 1).filter((w) => GEN1_WEEKLY[w]);
  return [...weeks.map(weeklyCardId), ...GEN1_SCHEDULE.map((d: number) => `genone-${d}`)];
}

/** Draw `count` copies out of what's left. `minted` maps `genone-12-rare` to the copies already out. */
export function drawWax(count: number, gen1Day: number, minted: Map<string, number>, random = Math.random) {
  if (gen1Day < 1) throw new Error('Gen 1 is not out yet');
  const pool = waxCardIds(gen1Day).flatMap((id) => (['common', 'uncommon', 'rare', 'legendary'] as Rarity[]).map((rarity) => ({
    card_id: id, rarity, left: Math.max(0, GEN1_SUPPLY[rarity] - (minted.get(supplyKey(id, rarity)) ?? 0)),
  })));
  let total = pool.reduce((n, p) => n + p.left, 0);
  if (total < count) throw new Error('There are not enough Gen 1 cards left to fill that');
  return Array.from({ length: count }, () => {
    let r = random() * total;
    const pick = pool.find((p) => (r -= p.left) < 0) ?? pool.findLast((p) => p.left > 0)!;
    pick.left--; total--;
    return { card_id: pick.card_id, rarity: pick.rarity };
  });
}

// ── Gen 1 Mythics ──
// Which songs have one, and from when, is the gen1_mythics table. Each comes in five numbered finishes that say
// where it was found. The copy number tells them apart, so no two copies of a card ever share a number.
// Keep in step with 20261228090000_gen1_mythics.sql and src/lib/gen1Mythics.ts.
export const MYTHIC_FINISHES = {
  daily: { from: 0, run: 50 }, free: { from: 50, run: 25 }, wax: { from: 75, run: 10 }, gold: { from: 85, run: 5 }, one_take: { from: 90, run: 1 },
} as const;
export type MythicFinish = keyof typeof MYTHIC_FINISHES;
/** Chance per wax pack, bought or free; per hobby box, on top of its 24 packs; and per claim of a song that has one. */
export const MYTHIC_CHANCE = { pack: 1 / 33, box: 1 / 10, daily: 1 / 20 };

/** Counter of one finish. It counts up inside the finish's own range: Wax Reflector goes 76 to 85. */
export const mythicKey = (cardId: string, finish: MythicFinish) => `mythic-${cardId}-${finish}`;
export const mythicCap = (finish: MythicFinish) => MYTHIC_FINISHES[finish].from + MYTHIC_FINISHES[finish].run;

/** Copies of this finish still out there. A song with no counter has no Mythic. */
export function mythicLeft(cardId: string, finish: MythicFinish, minted: Map<string, number>): number {
  const at = minted.get(mythicKey(cardId, finish));
  return at === undefined ? 0 : Math.max(0, mythicCap(finish) - at);
}

/** Pick one of the copies left, every copy equally likely, and take it off `minted`. Null when there are none. */
export function drawMythic(ids: string[], finish: MythicFinish, minted: Map<string, number>, random = Math.random): string | null {
  let r = random() * ids.reduce((n, id) => n + mythicLeft(id, finish, minted), 0);
  for (const id of ids) {
    const left = mythicLeft(id, finish, minted);
    if (left > 0 && (r -= left) < 0) {
      minted.set(mythicKey(id, finish), minted.get(mythicKey(id, finish))! + 1);
      return id;
    }
  }
  return null;
}

export type WaxCard = { card_id: string; rarity: Rarity; finish?: MythicFinish };
/**
 * Turn the lowest card of lucky packs into a Mythic. `cards` is whole packs of five; a box also gets one try at
 * Hobby Gold. A pack someone paid for holds Wax Reflectors, and one they won holds the Free Pack finish.
 */
export function addMythics(cards: WaxCard[], ids: string[], minted: Map<string, number>, opts: { free: boolean; box: boolean }, random = Math.random): WaxCard[] {
  const out = [...cards];
  const tiers = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];
  const put = (from: number, to: number, finish: MythicFinish) => {
    const id = drawMythic(ids, finish, minted, random);
    if (!id) return;
    let at = from;
    for (let i = from; i < to; i++) if (tiers.indexOf(out[i].rarity) < tiers.indexOf(out[at].rarity)) at = i;
    out[at] = { card_id: id, rarity: 'mythic', finish };
  };
  for (let p = 0; p + WAX_CARDS <= out.length; p += WAX_CARDS) if (random() < MYTHIC_CHANCE.pack) put(p, p + WAX_CARDS, opts.free ? 'free' : 'wax');
  if (opts.box && random() < MYTHIC_CHANCE.box) put(0, out.length, 'gold');
  return out;
}

/** The fixed run of a Gen 1 card. A Box Topper only comes as a Legendary, ten to a song. */
export function gen1Run(cardId: unknown, rarity: string): number {
  if (isTopperDay(cardDay(cardId))) return rarity === 'legendary' ? TOPPER_RUN : 0;
  return GEN1_SUPPLY[rarity] ?? 0;
}

/** Box Toppers a hobby box can hold now: the new songs of the next four weeks, never one that's already out. */
export function topperCardIds(gen1Day = getGen1Day()): string[] {
  if (gen1Day < 1) return [];
  const now = Math.floor((gen1Day - 1) / 7) + 1;
  return [1, 2, 3, 4].map((n) => now + n).filter((w) => GEN1_WEEKLY[w]).map(topperCardId);
}

/** How many Box Toppers are left, which is also how many hobby boxes can be sold. */
export function toppersLeft(gen1Day: number, minted: Map<string, number>): number {
  return topperCardIds(gen1Day).reduce((n, id) => n + Math.max(0, TOPPER_RUN - (minted.get(supplyKey(id, 'legendary')) ?? 0)), 0);
}

export function drawTopper(gen1Day: number, minted: Map<string, number>, random = Math.random) {
  let r = random() * toppersLeft(gen1Day, minted);
  for (const card_id of topperCardIds(gen1Day)) {
    const left = Math.max(0, TOPPER_RUN - (minted.get(supplyKey(card_id, 'legendary')) ?? 0));
    if (left > 0 && (r -= left) < 0) return { card_id, rarity: 'legendary' as Rarity };
  }
  throw new Error('Hobby boxes are sold out until the next new song');
}

/** A copy number for a Gen 1 card, or an error. A number is never made up, or two people could share one. */
export function gen1Edition(data: unknown): number {
  if (typeof data === 'number' && data > 0) return data;
  throw new Error(data === -1 ? 'Every copy of this card is gone' : 'Could not get a copy number. Please try again.');
}

/** Day of a `card-12`, `day-12`, `bombshell-12` or `genone-12` id; NaN for anything else. */
export function cardDay(cardId: unknown): number {
  const match = /^(?:card|day|bombshell|genone)-(\d{1,3})$/.exec(String(cardId ?? ''));
  return match ? Number(match[1]) : NaN;
}

/**
 * May this echo stand in for a rolled card in this pack?
 * Unreleased songs never come back as echoes, Prophecy always pays out a future song,
 * Bombshell packs only hold Bombshells, and Special Picks keeps its "Rare or higher" promise.
 */
export function echoFitsPack(packType: string, echo: any, today: number): boolean {
  if (NO_ECHO_PACKS.includes(packType)) return false;
  // Gen 1 runs are fixed, so a burned Gen 1 card is gone for good.
  if (isGen1Card(echo?.source_card_id || echo?.card_id)) return false;
  const day = Number(echo?.source_day) || cardDay(echo?.card_id);
  if (!isReleased(day, newestDayFor(echo?.source_card_id || echo?.card_id, today))) return false;
  if (packType === 'special_picks') {
    return ['rare', 'legendary', 'mythic'].includes(String(echo?.echo_rarity || echo?.rarity || 'common'));
  }
  return true;
}

export function getRarityRoll(packCategory: string, ctx?: ModifierContext, adminConfig?: any): { rarity: Rarity; proof: ProofType } {
  // Loaded dynamically from packs.json configuration
  const ROLL_RATES: Record<string, number[]> = {};
  for (const key of Object.keys(packData)) {
    ROLL_RATES[key] = (packData as any)[key].rates;
  }

  const PROOF_RATES: Record<string, number> = {
    prophecy: 3,
    alpha: 8,
  };

  let baseRates = ROLL_RATES[packCategory] || ROLL_RATES.taste;
  
  // Admin drop rate overrides
  if (adminConfig?.rollRates?.[packCategory]) {
    baseRates = adminConfig.rollRates[packCategory];
  }
  if (adminConfig?.dropRateOverrides?.[packCategory]) {
    baseRates = adminConfig.dropRateOverrides[packCategory];
  }
  
  let proofRate = PROOF_RATES[packCategory] || 0;
  if (adminConfig?.proofRates?.[packCategory] !== undefined) {
    proofRate = adminConfig.proofRates[packCategory];
  }

  if (proofRate > 0 && Math.random() * 100 < proofRate) {
    const proof: ProofType = packCategory === 'prophecy' ? 'proof_of_first' : 'heard_first';
    return { rarity: 'legendary', proof };
  }

  let finalRates = baseRates;
  let guaranteedFloor: Rarity | null = null;
  if (ctx && adminConfig) {
    const mods = applyActiveModifiers(baseRates, packCategory, ctx, adminConfig);
    finalRates = mods.adjustedRates;
    guaranteedFloor = mods.guaranteedFloor;
  }

  // Apply pity counter floor
  if (ctx) {
    const pityFloor = getPityFloor(ctx.pullsSinceRarePlus);
    if (pityFloor) {
      const RARITY_IDX: Record<Rarity, number> = { common: 0, uncommon: 1, rare: 2, legendary: 3, mythic: 4 };
      if (!guaranteedFloor || RARITY_IDX[pityFloor] > RARITY_IDX[guaranteedFloor]) {
        guaranteedFloor = pityFloor;
      }
    }
  }

  const roll = Math.random() * 100;
  let cumulative = 0;
  const rarityPool: Rarity[] = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];
  for (let i = 0; i < rarityPool.length; i++) {
    cumulative += (finalRates[i] || 0);
    if (roll < cumulative) {
       let selectedRarity = rarityPool[i];
       if (packCategory === 'special_picks' && (i === 0 || i === 1)) selectedRarity = 'rare';
       
       if (guaranteedFloor) {
         const RARITY_INDEX: Record<Rarity, number> = { common: 0, uncommon: 1, rare: 2, legendary: 3, mythic: 4 };
         if (RARITY_INDEX[selectedRarity] < RARITY_INDEX[guaranteedFloor]) {
           selectedRarity = guaranteedFloor;
         }
       }
       return { rarity: selectedRarity, proof: null };
    }
  }
  return { rarity: guaranteedFloor || 'common', proof: null };
}

export function rollDailyClaimRarity(adminConfig?: any): Rarity {
  let rates = [42, 30, 18, 10];
  if (adminConfig?.dailyClaimRates?.standard) {
    rates = adminConfig.dailyClaimRates.standard;
  }
  const roll = Math.random() * 100;
  let cumulative = 0;
  const rarityPool: Rarity[] = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];
  for (let i = 0; i < rarityPool.length; i++) {
    cumulative += (rates[i] || 0);
    if (roll < cumulative) return rarityPool[i];
  }
  return 'common';
}

export function drawCardDays(category: string, count: number, today: number, unownedMissedOut: number[]): number[] {
  const chosen: number[] = [];
  
  if (category === 'miss_out') {
    const pool = unownedMissedOut.length > 0 ? unownedMissedOut : Array.from({length: Math.max(1, today)}, (_, i) => i + 1);
    for (let i = 0; i < count; i++) {
      chosen.push(pool[Math.floor(Math.random() * pool.length)]);
    }
    return chosen;
  }
  
  if (category === 'prophecy') {
    const futureDays = LAST_DAY - today;
    for (let i = 0; i < count; i++) {
      if (futureDays <= 0) chosen.push(today);
      else chosen.push(today + 1 + Math.floor(Math.random() * futureDays));
    }
    return chosen;
  }
  
  // Taste, free, bombshell, bombshell_token, default: pick random up to today (e.g. Day 231)
  let pool = Array.from({length: Math.max(1, today)}, (_, i) => i + 1);
  if (category === 'light') {
    pool = pool.filter(d => getCardMood(d) === 'light');
    if (pool.length === 0) pool = [1];
  } else if (category === 'dark') {
    pool = pool.filter(d => getCardMood(d) === 'dark');
    if (pool.length === 0) pool = [1];
  }

  for (let i = 0; i < count; i++) {
    chosen.push(pool[Math.floor(Math.random() * pool.length)]);
  }
  return chosen;
}

// ═══════════════════════════════════════════════════════════════
// RC1 DAILY LIMITS (elevated for stress testing)
// ═══════════════════════════════════════════════════════════════

export const RC1_DAILY_STANDARD_LIMIT = 60;
export const RC1_DAILY_PREMIUM_LIMIT = 5;
export const DEFAULT_DAILY_TOKEN_LIMIT = 15;

// ═══════════════════════════════════════════════════════════════
// TOKEN SINK COSTS
// ═══════════════════════════════════════════════════════════════

export const TOKEN_PACK_COST = 275;
export const TARGETED_PULL_COST = 275;
export const TARGETED_PULL_MYTHIC_RATE = 0.01;
export const RARITY_UPGRADE_COST = 150;

// NFT mint costs
export const NFT_MINT_COSTS: Record<Rarity, number> = {
  common: 0,     // Not mintable
  uncommon: 0,   // Free to mint
  rare: 300,
  legendary: 600,
  mythic: 1200,
};

// NFT mintable supply caps
export const MINTABLE_CAPS: Record<Rarity, number> = {
  common: 0,
  uncommon: 50,
  rare: 25,
  legendary: 3,
  mythic: 1,
};
