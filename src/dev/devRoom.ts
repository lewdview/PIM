// Dev-only fixture for the first-person room. In `npm run dev`, /room?devRoom=pack, =box or =cards fills the store
// with a made-up collection (and a wax pack or hobby box to open), so the room can be checked without an account.
// RoomPage only reads this when import.meta.env.DEV is true.
import catalog from '../data/song_catalog.json';
import { GEN1_SCHEDULE } from '../data/gen1Schedule';
import { PACK_CONFIGS, type Rarity } from '../utils/rarity';
import { boxToppers, getGen1CoverUrl } from '../lib/gen1';
import { useVaultStore, type RevealPackMeta } from '../store/useVaultStore';
import type { OwnedCard, VaultCard } from '../services/vaultService';

type Song = { day: number; title: string; bpm: number; mood: string; coverArt: string; audioUrl: string };
const songs = new Map((catalog as unknown as Song[]).map((s) => [s.day, s]));

function own(day: number, rarity: Rarity, gen1: boolean, n: number, over: Partial<VaultCard> = {}): OwnedCard {
  const s = songs.get(day), cardId = over.id ?? (gen1 ? `genone-${day}` : `card-${day}`);
  const card = { id: cardId, day, title: s?.title ?? '', mood: s?.mood ?? 'dark', rarity, tempo: s?.bpm, coverUrl: (gen1 && getGen1CoverUrl(day, rarity)) || s?.coverArt || '', audioUrl: s?.audioUrl ?? '', genre: [], tags: [], ...over } as unknown as VaultCard;
  return { id: `dev-${cardId}-${rarity}-${n}`, cardId, card, source: gen1 ? 'pack_wax' : 'dev', claimedAt: '2026-12-30T00:00:00Z', edition: n, cardSet: gen1 ? 'gen-1' : 'gen-0' };
}

export function fillDevRoom(kind: string): void {
  const store = useVaultStore.getState(), day = (i: number) => GEN1_SCHEDULE[i % 28];
  const pack = (p: number) => (['common', 'common', 'uncommon', 'rare', p % 3 ? 'uncommon' : 'legendary'] as Rarity[]).map((r, i) => own(day(p * 5 + i), r, true, p * 5 + i + 1));
  const held = [0, 1, 2, 4, 8, 9].map((i) => own(day(i), i % 4 ? 'common' : 'rare', true, 300 + i)).concat([1, 2, 3, 5, 9, 42, 100].map((d) => own(d, d === 42 ? 'legendary' : 'common', false, d)));
  const top = boxToppers(1)[0], packs = kind === 'box' ? 24 : kind === 'pack' ? 1 : 0, fresh = Array.from({ length: packs }, (_, p) => pack(p)).flat();
  if (kind === 'box' && top) fresh.push(own(Number(top.id.replace(/\D/g, '')), 'legendary', true, 3, { id: top.id, title: top.song.title, coverUrl: top.song.art?.poster ?? '' }));
  store.setCollection([...held, ...fresh]);
  const cfg = PACK_CONFIGS.wax;
  if (packs) store.startReveal(fresh, { category: 'wax', size: 'single', label: cfg.label, icon: cfg.icon, accent: cfg.accent, gradient: cfg.gradient, price: '', cardCount: fresh.length, revealType: 'cinematic' } as RevealPackMeta);
}
