// Dev-only pack fixture. Opening /vault/reveal?devPack=cinematic (or =tap / =slide) in
// `npm run dev` starts a reveal with mock cards, so the pack opening flow can be checked
// locally without buying or claiming anything. `&cards=N` sets the card count (1-10).
// PackRevealPage only reads this when import.meta.env.DEV is true.
import type { RevealPackMeta } from '../store/useVaultStore';
import type { OwnedCard, VaultCard } from '../services/vaultService';
import type { Rarity } from '../utils/rarity';
import { STORAGE_BASE } from '../services/supabaseClient';

const RARITIES: Rarity[] = ['rare', 'uncommon', 'common', 'legendary', 'common', 'rare', 'uncommon', 'common', 'mythic', 'common'];

const COVERS = [
  { day: 13, title: 'Dashboard of Life', file: 'january/13%20-%20Dashboard%20of%20Life.jpg' },
  { day: 1, title: "We're Going Crazy World", file: 'january/01%20-%20Were%20Going%20Crazy%20World.jpg' },
  { day: 3, title: 'You Like Steve Earle', file: 'january/03%20-%20You%20Like%20Steve%20Earle.jpg' },
];

function mockCard(i: number): VaultCard {
  const cover = COVERS[i % COVERS.length];
  const rarity = RARITIES[i % RARITIES.length];
  return {
    id: `dev-pack-card-${i + 1}`,
    day: cover.day,
    title: cover.title,
    storageTitle: cover.title,
    mood: 'dark',
    rarity,
    energy: 0.5,
    valence: 0.5,
    tempo: 120,
    genre: ['Alternative'],
    tags: ['dev'],
    coverUrl: `${STORAGE_BASE}covers/${cover.file}`,
    audioUrl: '',
    description: 'Dev fixture card.',
    claimedCount: 1,
    maxSupply: 1000,
  } as VaultCard;
}

export type DevPackType = RevealPackMeta['revealType'];

/** Reads ?devPack=cinematic|tap|slide&cards=N; null when absent or invalid. */
export function readDevPackParams(search: string): { type: DevPackType; count: number } | null {
  const params = new URLSearchParams(search);
  const type = params.get('devPack');
  if (type !== 'cinematic' && type !== 'tap' && type !== 'slide') return null;
  const n = Number(params.get('cards') ?? 3);
  const count = Number.isFinite(n) ? Math.min(10, Math.max(1, Math.round(n))) : 3;
  return { type, count };
}

export function buildDevPack(type: DevPackType, count: number): { cards: OwnedCard[]; meta: RevealPackMeta } {
  const stamp = Date.now();
  const cards: OwnedCard[] = Array.from({ length: count }, (_, i) => {
    const card = mockCard(i);
    return {
      id: `dev-pack-owned-${i + 1}-${stamp}`,
      cardId: card.id,
      card,
      source: 'pack_purchase',
      claimedAt: new Date(stamp).toISOString(),
      edition: i + 1,
    };
  });
  const meta: RevealPackMeta = {
    category: 'taste',
    size: count === 1 ? 'single' : count === 3 ? 'trio' : 'booster',
    label: 'DEV VAULT PACK',
    icon: '⚡',
    accent: '#00E5FF',
    gradient: 'linear-gradient(160deg, #0a1020 0%, #152540 40%, #081018 100%)',
    price: 'DEV',
    cardCount: count,
    revealType: type,
    fixture: true,
  };
  return { cards, meta };
}
