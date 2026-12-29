/**
 * gen0Shop.ts: what the four Gen 0 packs are called and what each one promises.
 * Sizes, prices and odds come from src/data/packs.json, the same file vault-engine reads.
 */
import { GEN0_PACKS, PACK_CONFIGS, type Gen0Pack } from '../utils/rarity';
import { packsForSale, type PitPack } from '../pages/vaultShop/clawPits';

const WORDS: Record<Gen0Pack, { name: string; promise: string }> = {
  elite: { name: 'Elite Pack', promise: 'A Legendary or Mythic in every pack.' },
  bombshell: { name: 'Bombshell Foil', promise: 'Gen 0 songs in Bombshell art.' },
  completer: { name: 'Set Completer', promise: 'Only songs you don’t own yet.' },
  foil: { name: 'Foil Pack', promise: 'Any of the 365 songs.' },
};

export interface Gen0Item { category: Gen0Pack; name: string; promise: string; rates: number[]; hitRates?: number[]; sizes: PitPack[]; pack: PitPack }

export const gen0Item = (category: Gen0Pack, art: 'dark' | 'light' = 'dark'): Gen0Item => {
  const sizes = packsForSale(category, art);
  const { rates, hitRates } = PACK_CONFIGS[category];
  return { category, ...WORDS[category], rates, hitRates, sizes, pack: sizes[0] };
};

export const GEN0_SHOP = GEN0_PACKS.map((c) => gen0Item(c));
