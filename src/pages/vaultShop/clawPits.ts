import { PACK_CONFIGS, isPackOnSale, type PackCategory, type PackSize } from '../../utils/rarity';
import { getPackCoverFallback } from '../../utils/cardVariants';

/** One pack for sale in the shop, or in the bonus claw's pile. */
export interface PitPack {
  id: string;
  category: PackCategory;
  size: PackSize;
  label: string;
  description: string;
  icon: string;
  accent: string;
  gradient: string;
  cardCount: number;
  price: string;
  priceValue: number;
  /** 'usd' goes through PaymentSelectModal, 'spark' spends V⚡, 'free' is the daily free pack. */
  currency: 'usd' | 'spark' | 'free';
  coverImage?: string;
  /** Price in sparks, when they can buy it. */
  sparks?: number;
  clawOnly?: boolean;
}

export interface ClawPit {
  id: string;
  name: string;
  icon: string;
  accent: string;
  blurb: string;
  /** [category, size] pairs; empty → every tier of `category`. */
  category?: PackCategory;
  picks?: Array<[PackCategory, PackSize]>;
}

export function packsForPit(pit: ClawPit, bombshellArt: 'dark' | 'light'): PitPack[] {
  const pairs: Array<[PackCategory, PackSize]> = pit.picks
    ?? (PACK_CONFIGS[pit.category!]?.tiers ?? []).map(t => [pit.category!, t.size as PackSize]);

  return pairs.flatMap(([category, size]) => {
    const cfg = PACK_CONFIGS[category];
    const tier = cfg?.tiers.find(t => t.size === size);
    if (!cfg || !tier) return [];
    const t = tier as typeof tier & { coverImage?: string; darkCoverImage?: string; lightCoverImage?: string };
    const c = cfg as typeof cfg & { coverImage?: string };
    // Same art the pack shop's cartridges use: bombshell tiers have their own covers,
    // every other pack shows a representative day cover.
    const cover = (bombshellArt === 'light' ? (t.lightCoverImage ?? t.coverImage) : (t.darkCoverImage ?? t.coverImage))
      ?? c.coverImage ?? getPackCoverFallback(category);
    return [{
      id: `${category}:${size}`,
      category,
      size,
      label: tier.label ?? cfg.label,
      description: cfg.description,
      icon: cfg.icon,
      accent: cfg.accent,
      gradient: cfg.gradient,
      cardCount: tier.cardCount,
      price: tier.price,
      priceValue: tier.priceValue,
      currency: tier.priceValue > 0 ? 'usd' : 'free',
      sparks: tier.sparks,
      clawOnly: tier.clawOnly,
      coverImage: cover,
    } satisfies PitPack];
  });
}

/** The same pack, paid for in sparks. */
export const withSparks = (pack: PitPack): PitPack => ({ ...pack, price: `${pack.sparks} V⚡`, currency: 'spark' });

/** Every size of a pack that the shop sells. */
export const packsForSale = (category: PackCategory, bombshellArt: 'dark' | 'light' = 'dark'): PitPack[] =>
  packsForPit({ id: category, name: '', icon: '', accent: '', blurb: '', category }, bombshellArt).filter((p) => !p.clawOnly);

/**
 * Every pack the bonus claw can award. Gen 1 wax packs join once Gen 1 is out, and a hobby box
 * while any are left. Must match CLAW_PRIZES in vault-engine.
 */
export function clawPrizePacks(bombshellArt: 'dark' | 'light', boxesLeft = 0): PitPack[] {
  const picks: Array<[PackCategory, PackSize]> = [
    ['foil', 'double'], ['foil', 'single'], ['foil', 'bulk'],
    ['bombshell', 'single'], ['bombshell', 'double'], ['bombshell', 'five' as PackSize], ['bombshell', 'ten'], ['bombshell', 'twentyfive'],
    ['completer', 'single'], ['elite', 'single'],
    ...(isPackOnSale('wax') ? [['wax', 'single'], ...(boxesLeft > 0 ? [['wax', 'box']] : [])] as Array<[PackCategory, PackSize]> : []),
  ];
  const all = packsForPit({ id: 'claw', name: '', icon: '', accent: '', blurb: '', picks }, bombshellArt);
  // Deterministic interleave: alternate from the front and back of the machine.
  const out: PitPack[] = [];
  for (let i = 0, j = all.length - 1; i <= j; i++, j--) {
    out.push(all[i]);
    if (i !== j) out.push(all[j]);
  }
  return out;
}

/**
 * How likely the claw is to land each pack, by its card count: small packs are common and
 * the big bundles are rare. vault-engine rolls the real prize with the same table
 * (CLAW_WEIGHT_BY_CARDS and CLAW_WEIGHT_BY_PACK); this copy only matters against an older vault-engine that still
 * takes the client's pick.
 */
const CLAW_WEIGHT_BY_CARDS: Array<[number, number]> = [[1, 40], [2, 30], [5, 10], [10, 4], [15, 3], [25, 1]];

/** Three cards that sell for more than their count says: weighted like the bundles at the same price. */
const CLAW_WEIGHT_BY_PACK: Record<string, number> = { elite: 1, completer: 4 };

/** A hobby box: the rarest prize, about 1 pull in 2,000. */
const CLAW_BOX_WEIGHT = 0.07;

export function clawPrizeWeight({ category, cardCount }: Pick<PitPack, 'category' | 'cardCount'>): number {
  if (category === 'wax' && cardCount > 100) return CLAW_BOX_WEIGHT;
  if (CLAW_WEIGHT_BY_PACK[category] !== undefined) return CLAW_WEIGHT_BY_PACK[category];
  for (const [cards, w] of CLAW_WEIGHT_BY_CARDS) if (cardCount <= cards) return w;
  return 0.5;
}

/** Weighted random prize from the claw's packs. */
export function rollClawPrize(packs: PitPack[]): PitPack {
  const total = packs.reduce((sum, p) => sum + clawPrizeWeight(p), 0);
  let r = Math.random() * total;
  for (const p of packs) {
    r -= clawPrizeWeight(p);
    if (r <= 0) return p;
  }
  return packs[0];
}
