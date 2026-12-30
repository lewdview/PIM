import {
  getAdminConfig,
  recordPull,
} from './adminConfig';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'legendary' | 'mythic';

export interface RarityConfig {
  name: Rarity;
  label: string;
  weight: number;
  color: string;
  cssClass: string;
  points: number;
  /** Vault Tokens earned when selling this card */
  tokenValue: number;
}

export const RARITY_CONFIG: Record<Rarity, RarityConfig> = {
  common: {
    name: 'common',
    label: 'COMMON',
    weight: 60,
    color: '#8a8ea0',
    cssClass: 'rarity-common',
    points: 1,
    tokenValue: 3,
  },
  uncommon: {
    name: 'uncommon',
    label: 'UNCOMMON',
    weight: 25,
    color: '#4ade80',
    cssClass: 'rarity-uncommon',
    points: 2,
    tokenValue: 10,
  },
  rare: {
    name: 'rare',
    label: 'RARE',
    weight: 12,
    color: '#3b82f6',
    cssClass: 'rarity-rare',
    points: 5,
    tokenValue: 30,
  },
  legendary: {
    name: 'legendary',
    label: 'LEGENDARY',
    weight: 3,
    color: '#b44dff',
    cssClass: 'rarity-legendary',
    points: 10,
    tokenValue: 80,
  },
  mythic: {
    name: 'mythic',
    label: 'MYTHIC',
    weight: 0, // Only via daily claim on featured day
    color: '#ffd700',
    cssClass: 'rarity-mythic',
    points: 25,
    tokenValue: 200,
  },
};

export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];

/**
 * Vault prestige a copy of each rarity adds (calculatePrestigeScore and the
 * leaderboard). This is the only thing rarity adds up: card rarity never
 * changes the in-song score multiplier, which comes from combo and power-ups.
 */
export const PRESTIGE_POINTS: Record<Rarity, number> = { common: 10, uncommon: 25, rare: 60, legendary: 350, mythic: 800 };

/**
 * Get the default supply cap for a rarity tier.
 * Matches backend vault-engine logic.
 */
import { getCurrentDay, getDayIndex } from './dayCalc';
import { gen1Run, getGen1Day, isGen1Card } from '../lib/gen1';

export function getSupplyCap(rarity: Rarity, cardDay?: number, today = getCurrentDay()): number {
  if (rarity === 'mythic') return 1;

  const day = cardDay ?? 1;
  const age = Math.max(0, today - day);

  if (age >= 180) {
    const caps: Record<Rarity, number> = {
      mythic: 1,
      legendary: 5,
      rare: 50,
      uncommon: 500,
      common: 1000
    };
    return caps[rarity] || 1000;
  } else if (age >= 30) {
    const caps: Record<Rarity, number> = {
      mythic: 1,
      legendary: 3,
      rare: 35,
      uncommon: 250,
      common: 500
    };
    return caps[rarity] || 500;
  } else {
    // Launch Week
    const caps: Record<Rarity, number> = {
      mythic: 1,
      legendary: 2,
      rare: 15,
      uncommon: 100,
      common: 250
    };
    return caps[rarity] || 250;
  }
}

/** Print run of a card (no limit for a Gen 1 Mythic, whose number says its own run), counted from when its own set released that day. */
export function getCardSupplyCap(card: { id?: string; day?: number; rarity?: string; fromShards?: boolean } | null | undefined): number {
  const rarity = (card?.rarity || 'common') as Rarity;
  if (card?.fromShards || (rarity === 'mythic' && isGen1Card(card))) return Infinity; // no print run
  return isGen1Card(card) ? gen1Run(card?.day ?? 0, rarity) : getSupplyCap(rarity, card?.day);
}

export function getMintableCap(rarity: Rarity): number {
  const caps: Record<Rarity, number> = {
    mythic: 1,
    legendary: 3,
    rare: 25,
    uncommon: 50,
    common: 0
  };
  return caps[rarity] || 0;
}

// ===== SPECIAL PROOF TYPES =====
export type ProofType = 'proof_of_first' | 'heard_first' | null;

// ===== ULTRA REWARD =====
export interface UltraReward {
  type: 'custom_song';
  label: string;
  description: string;
}

import packData from '../data/packs.json';

// ===== ROLL RATES & CONFIGS GENERATED FROM JSON =====
export const ROLL_RATES: Record<string, number[]> = {};
export const PACK_CONFIGS: Record<PackCategory, PackConfig> = {} as any;

for (const key of Object.keys(packData)) {
  const cfg = (packData as any)[key];
  ROLL_RATES[key] = cfg.rates;
  PACK_CONFIGS[key as PackCategory] = {
    category: cfg.category as PackCategory,
    label: cfg.label,
    description: cfg.description,
    icon: cfg.icon,
    accent: cfg.accent,
    gradient: cfg.gradient,
    rates: cfg.rates || [100, 0, 0, 0],
    hitRates: cfg.hitRates,
    tiers: cfg.tiers,
    filter: cfg.filter
  };
}

/**
 * Roll rarity for the DAILY CLAIM.
 * Reads rates from admin config.
 * Mythic ONLY if it's the actual featured day for that card.
 */
export function rollDailyClaimRarity(isFeaturedDay: boolean): Rarity {
  const config = getAdminConfig();
  const rates = isFeaturedDay
    ? config.dailyClaimRates.featured
    : config.dailyClaimRates.standard;

  const roll = Math.random() * 100;
  let cumulative = 0;
  const rarityPool: Rarity[] = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];

  for (let i = 0; i < rarityPool.length; i++) {
    cumulative += (rates[i] || 0);
    if (roll < cumulative) {
      const result = rarityPool[i];
      recordPull(result);
      return result;
    }
  }

  recordPull('common');
  return 'common';
}

export type PackCategory = 'free' | 'wax' | 'foil' | 'elite' | 'completer' | 'bombshell' | 'taste' | 'light' | 'dark' | 'miss_out' | 'month' | 'special_picks' | 'prophecy' | 'alpha' | 'vault_token' | 'bombshell_token' | 'targeted_pull' | 'rarity_upgrade' | 'token_bundle';
export type PackSize = 'single' | 'box' | 'double' | 'triple' | 'ten' | 'twentyfive' | 'fifty' | 'bulk' | 'pouch' | 'crate' | 'stash' | 'hoard';

export interface PackTier {
  size: PackSize | string;
  cardCount: number;
  price: string;
  priceValue: number;
  label?: string;
  tokenAmount?: number;
  bonus?: number;
  popular?: boolean;
  bestValue?: boolean;
  packsUnlocked?: number;
  coverImage?: string;
  darkCoverImage?: string;
  lightCoverImage?: string;
  /** What it costs in sparks. Left out when sparks can't buy it. */
  sparks?: number;
  /** Only the bonus claw gives this size. */
  clawOnly?: boolean;
}

export interface PackConfig {
  category: PackCategory;
  label: string;
  description: string;
  icon: string;
  accent: string;
  gradient: string;
  rates: number[];
  /** Elite: the odds of its guaranteed card. */
  hitRates?: number[];
  tiers: PackTier[];
  filter?: string;
}

/** The Gen 0 packs in the shop. Older pack kinds are only rewards now. Keep in step with ON_SALE in vault-engine/index.ts. */
export const GEN0_PACKS = ['elite', 'bombshell', 'completer', 'foil'] as const;
export type Gen0Pack = (typeof GEN0_PACKS)[number];

export function isPackOnSale(category: string, now = Date.now()): boolean {
  if (category === 'wax') return getGen1Day(getDayIndex(now)) > 0;
  return category === 'free' || category === 'token_bundle' || (GEN0_PACKS as readonly string[]).includes(category);
}

// Legacy compat — kept so existing code that imports PackType doesn't break
export type PackType = PackCategory;
