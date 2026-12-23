import type { Rarity } from './rarity';
import type { OwnedCard, VaultCard } from '../services/vaultService';
import bombshellCoversMapRaw from '../game/bombshell_covers_map.json';

import { STORAGE_BASE } from '../services/supabaseClient';
import { isGen1Card } from '../lib/gen1';

export interface BombshellDayCovers {
  day: number;
  dir: string;
  lbFiles: string[];
  normalFiles: string[];
  totalCovers: number;
}

export const BOMBSHELL_COVERS_MAP: Record<string, BombshellDayCovers> = bombshellCoversMapRaw as Record<string, BombshellDayCovers>;

const SUPABASE_BASE = STORAGE_BASE;
const LOCAL_BASE = '/@fs/Volumes/extremeUno/th3scr1b3-365-warp/365-releases/rare_covers/';

/**
 * Resolves full public Supabase or local URL for a specific bombshell cover file.
 */
export function getBombshellCoverUrl(day: number, fileName: string): string {
  const useLocal = (typeof localStorage !== 'undefined' && 
    (localStorage.getItem('opt_useLocalFiles') === 'true' || localStorage.getItem('useLocalFiles') === 'true')) || 
    (import.meta.env && import.meta.env.VITE_USE_LOCAL_FILES === 'true');

  if (useLocal) {
    return `${LOCAL_BASE}day ${day}/${fileName}`;
  }

  return `${SUPABASE_BASE}rare_covers/day%20${day}/${encodeURIComponent(fileName)}`;
}

/**
 * Returns ordered candidate URLs to try for a Bombshell cover.
 * Completely independent of month folders (Supabase <-> Local <-> Sibling covers).
 */
export function getBombshellCoverCandidates(day: number, fileName: string): string[] {
  const useLocal = (typeof localStorage !== 'undefined' && 
    (localStorage.getItem('opt_useLocalFiles') === 'true' || localStorage.getItem('useLocalFiles') === 'true')) || 
    (import.meta.env && import.meta.env.VITE_USE_LOCAL_FILES === 'true');
  const isLocalhost = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  const primary = getBombshellCoverUrl(day, fileName);
  const rareUrl = `${SUPABASE_BASE}rare_covers/day%20${day}/${encodeURIComponent(fileName)}`;
  const legacyGirlUrl = `${SUPABASE_BASE}girl-covers/days/day%20${day}/${encodeURIComponent(fileName)}`;
  const localUrl = `${LOCAL_BASE}day ${day}/${fileName}`;

  const candidates: string[] = [primary];
  if (primary !== rareUrl) candidates.push(rareUrl);
  if (primary !== legacyGirlUrl) candidates.push(legacyGirlUrl);
  if ((useLocal || isLocalhost) && primary !== localUrl) candidates.push(localUrl);

  // Sibling cover fallback for this day if specific file is missing
  const dayCovers = getBombshellDayCovers(day);
  const allDayFiles = [...dayCovers.lbFiles, ...dayCovers.normalFiles];
  for (const f of allDayFiles) {
    if (f !== fileName) {
      const sibUrl = getBombshellCoverUrl(day, f);
      if (!candidates.includes(sibUrl)) {
        candidates.push(sibUrl);
      }
    }
  }

  // Canonical fallback pack cover if all day-specific bombshell files are missing
  candidates.push(DEFAULT_BOMBSHELL_PACK_COVER);

  return Array.from(new Set(candidates)).filter(Boolean);
}

/**
 * Get available cover list for a specific day.
 */
export function getBombshellDayCovers(day: number): BombshellDayCovers {
  const entry = BOMBSHELL_COVERS_MAP[String(day)];
  if (entry) return entry;

  return {
    day,
    dir: `day ${day}`,
    lbFiles: [],
    normalFiles: [],
    totalCovers: 0,
  };
}

export const DEFAULT_BOMBSHELL_PACK_COVER = '/data/packs/bombshell_dark_1card.jpg';

export const BOMBSHELL_LIGHT_PACK_COVERS: Record<number, string> = {
  1: '/data/packs/bombshell_light_1card.jpg',
  2: '/data/packs/bombshell_light_2cards.jpg',
  5: '/data/packs/bombshell_light_5cards.jpg',
  10: '/data/packs/bombshell_light_10cards.jpg',
  25: '/data/packs/bombshell_light_25cards.jpg',
  50: '/data/packs/bombshell_light_50cards.jpg',
};

export const BOMBSHELL_DARK_PACK_COVERS: Record<number, string> = {
  1: '/data/packs/bombshell_dark_1card.jpg',
  2: '/data/packs/bombshell_dark_2cards.jpg',
  5: '/data/packs/bombshell_dark_5cards.jpg',
  10: '/data/packs/bombshell_dark_10cards.jpg',
  25: '/data/packs/bombshell_dark_25cards.jpg',
  50: '/data/packs/bombshell_dark_50cards.jpg',
};

/**
 * Master collection of all 12 Bombshell pack cover images across Light and Dark editions.
 */
export const ALL_BOMBSHELL_PACK_COVERS = [
  ...Object.values(BOMBSHELL_LIGHT_PACK_COVERS),
  ...Object.values(BOMBSHELL_DARK_PACK_COVERS),
  '/data/packs/bs_cover.png',
];

/**
 * Returns candidate cover images for a bombshell pack (top = dark, bot = light).
 */
export function getBombshellPackCovers(cardCount: number = 1): { top: string; bot: string; dark: string; light: string } {
  const normalizedCount = cardCount >= 50 ? 50 : cardCount >= 25 ? 25 : cardCount >= 10 ? 10 : cardCount >= 5 ? 5 : cardCount >= 2 ? 2 : 1;
  const dark = BOMBSHELL_DARK_PACK_COVERS[normalizedCount] || DEFAULT_BOMBSHELL_PACK_COVER;
  const light = BOMBSHELL_LIGHT_PACK_COVERS[normalizedCount] || DEFAULT_BOMBSHELL_PACK_COVER;
  return {
    top: dark,
    bot: light,
    dark,
    light,
  };
}

/**
 * Returns a pack design from the Bombshell collection matching the card count and optional theme.
 */
export function getRandomBombshellPackCover(cardCount: number = 1, theme?: 'light' | 'dark'): string {
  const { dark, light } = getBombshellPackCovers(cardCount);
  if (theme === 'light') return light;
  if (theme === 'dark') return dark;
  return Math.random() < 0.5 ? dark : light;
}

/**
 * Returns a featured close-up bombshell cover URL for pack backgrounds and foil artwork embedding.
 */
export function getFeaturedBombshellFoilCover(day?: number, cardCount: number = 1, theme?: 'light' | 'dark'): string {
  return getRandomBombshellPackCover(cardCount, theme);
}

/**
 * Deterministically or randomly select an artwork for a Bombshell card pull:
 * Both Letterbox (LB) and Normal (Full Frame) covers can be pulled on ANY card rarity tier.
 * Falls back gracefully if a category is empty for that day.
 */
export function pickBombshellArtwork(
  day: number,
  rarity?: Rarity,
  preferredIndex?: number
): { fileName: string; coverUrl: string; isLB: boolean } {
  const dayCovers = getBombshellDayCovers(day);
  const allFiles = [...dayCovers.lbFiles, ...dayCovers.normalFiles];

  // If no files found in map, fallback to formatted standard name
  if (allFiles.length === 0) {
    const padDay = String(day).padStart(3, '0');
    const isLB = Math.random() > 0.5;
    const fallbackName = isLB ? `lb day ${padDay} - 01.jpg` : `day ${padDay} - 01.jpg`;
    return {
      fileName: fallbackName,
      coverUrl: getBombshellCoverUrl(day, fallbackName),
      isLB,
    };
  }

  const selectedIdx = preferredIndex !== undefined && preferredIndex >= 0
    ? preferredIndex % allFiles.length
    : Math.floor(Math.random() * allFiles.length);

  const selectedFile = allFiles[selectedIdx];
  const isLB = selectedFile.toLowerCase().startsWith('lb');

  return {
    fileName: selectedFile,
    coverUrl: getBombshellCoverUrl(day, selectedFile),
    isLB,
  };
}

/**
 * Get user-selected active custom cover preference for a specific day.
 */
export function getCustomBombshellCover(day: number): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(`preferred_bombshell_cover_${day}`);
  } catch {
    return null;
  }
}

/**
 * Set user-selected active custom cover preference for a specific day.
 */
export function setCustomBombshellCover(day: number, fileName: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`preferred_bombshell_cover_${day}`, fileName);
    window.dispatchEvent(new CustomEvent('bombshell_cover_changed', { detail: { day, fileName } }));
  } catch {}
}

/**
 * Resolves the active display cover for a day (honoring user preference, owned cards, or day default).
 */
export function getActiveBombshellCover(
  day: number,
  unlockedCovers?: Set<string>,
  latestCard?: OwnedCard
): { fileName: string; coverUrl: string; isLB: boolean } {
  const dayCovers = getBombshellDayCovers(day);
  const customPref = getCustomBombshellCover(day);

  let fileName = '';
  if (customPref && (unlockedCovers?.has(customPref) || dayCovers.totalCovers > 0)) {
    fileName = customPref;
  } else if (latestCard?.coverArtwork) {
    fileName = latestCard.coverArtwork;
  } else if (unlockedCovers && unlockedCovers.size > 0) {
    fileName = Array.from(unlockedCovers)[0];
  } else if (dayCovers.normalFiles.length > 0) {
    fileName = dayCovers.normalFiles[0];
  } else if (dayCovers.lbFiles.length > 0) {
    fileName = dayCovers.lbFiles[0];
  } else {
    fileName = `day ${String(day).padStart(3, '0')} - 01.jpg`;
  }

  const isLB = fileName.toLowerCase().startsWith('lb');
  return {
    fileName,
    coverUrl: getBombshellCoverUrl(day, fileName),
    isLB,
  };
}

/**
 * The cover file a bombshell copy was actually pulled with. This is the copy's
 * identity (it is what unlocks the cover), so it never follows the player's
 * preferred-cover choice.
 */
export function getOwnBombshellCoverFile(c: OwnedCard | null | undefined): string | null {
  if (!c) return null;
  const art = (c as any).coverArtwork || (c.card as any)?.coverArtwork;
  if (art) return art;
  let urlFile = (c.card?.coverUrl || '').split(/[?#]/)[0].split('/').pop() || '';
  try { urlFile = decodeURIComponent(urlFile); } catch {}
  return urlFile || null;
}

/**
 * Check if a card belongs to the Bombshell set.
 */
export function isBombshellCard(cardOrOwned: any): boolean {
  if (!cardOrOwned || isGen1Card(cardOrOwned)) return false;

  // Explicit cardSet property
  const setStr = cardOrOwned.cardSet || cardOrOwned.card_set || cardOrOwned.card?.cardSet || cardOrOwned.card?.card_set;
  if (typeof setStr === 'string' && setStr.toLowerCase() === 'bombshell') return true;

  // Card ID prefix (e.g. "bombshell-1", "bombshell-day-1")
  const cardId = cardOrOwned.cardId || cardOrOwned.card_id || cardOrOwned.card?.id || cardOrOwned.id;
  if (typeof cardId === 'string' && cardId.toLowerCase().startsWith('bombshell')) return true;

  // Pack / Pull source (e.g. "Bombshell Pack", "The Bombshell Archive", "pack_bombshell")
  const source = cardOrOwned.source || cardOrOwned.card?.source;
  if (typeof source === 'string' && source.toLowerCase().includes('bombshell')) return true;

  // Proof metadata
  if (cardOrOwned.proof && typeof cardOrOwned.proof === 'object') {
    if (cardOrOwned.proof.set === 'bombshell' || cardOrOwned.proof.type === 'bombshell') return true;
  }

  // Cover Artwork filename check (e.g. "lb day 001 - 01.jpg", "day 001 - 01.jpg")
  const coverArtwork = cardOrOwned.coverArtwork || cardOrOwned.cover_artwork || cardOrOwned.card?.coverArtwork;
  if (typeof coverArtwork === 'string' && coverArtwork.trim().length > 0) {
    const lower = coverArtwork.toLowerCase();
    if (lower.startsWith('lb day') || lower.startsWith('day ') || lower.includes('day_') || /^(lb\s*)?day\s*\d+/i.test(lower)) {
      return true;
    }
  }

  // Cover URL path inspection (e.g. /girl-covers/days/day 1/...)
  const coverUrl = cardOrOwned.coverUrl || cardOrOwned.cover_url || cardOrOwned.card?.coverUrl || cardOrOwned.card?.cover_url;
  if (typeof coverUrl === 'string') {
    const lowerUrl = coverUrl.toLowerCase();
    if (
      lowerUrl.includes('/girl-covers/') || 
      lowerUrl.includes('/rare_covers/') || 
      lowerUrl.includes('rare_covers') || 
      lowerUrl.includes('girl-covers')
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Get all unlocked cover filenames for a specific day from the user's collection.
 */
export function getBombshellUnlockedCoversForDay(collection: OwnedCard[], day: number): Set<string> {
  const unlocked = new Set<string>();
  const dayCovers = getBombshellDayCovers(day);
  const allDayFiles = new Set([...dayCovers.lbFiles, ...dayCovers.normalFiles]);

  for (const c of collection) {
    if (!c || !c.card || c.card.day !== day) continue;
    if (!isBombshellCard(c)) continue;

    // Check specific cover artwork field
    const artwork = (c as any).coverArtwork || (c.card as any).coverArtwork;
    if (artwork && allDayFiles.has(artwork)) {
      unlocked.add(artwork);
      continue;
    }

    // Check by matching the coverUrl's file name exactly. A substring match would let
    // "lb day 001 - 01.jpg" also unlock "day 001 - 01.jpg".
    const coverUrl = c.card.coverUrl || '';
    let urlFile = coverUrl.split(/[?#]/)[0].split('/').pop() || '';
    try { urlFile = decodeURIComponent(urlFile); } catch {}
    if (allDayFiles.has(urlFile)) unlocked.add(urlFile);
  }

  return unlocked;
}

/**
 * Global Bombshell Collection Statistics.
 */
export function getBombshellCollectionStats(collection: OwnedCard[]): {
  totalUnlockedCovers: number;
  totalAvailableCovers: number;
  daysWithAtLeastOne: number;
  percentComplete: number;
} {
  let totalAvailableCovers = 0;
  let totalUnlockedCovers = 0;
  let daysWithAtLeastOne = 0;

  for (let day = 1; day <= 365; day++) {
    const dayCovers = getBombshellDayCovers(day);
    totalAvailableCovers += dayCovers.totalCovers;

    const unlockedSet = getBombshellUnlockedCoversForDay(collection, day);
    totalUnlockedCovers += unlockedSet.size;

    if (unlockedSet.size > 0) {
      daysWithAtLeastOne++;
    }
  }

  const percentComplete = totalAvailableCovers > 0 
    ? Math.round((totalUnlockedCovers / totalAvailableCovers) * 100) 
    : 0;

  return {
    totalUnlockedCovers,
    totalAvailableCovers,
    daysWithAtLeastOne,
    percentComplete,
  };
}

/**
 * Resolves the High-Resolution PNG URL from the 'hi res' folder inside the day directory.
 */
export function getBombshellHiResPngUrl(day: number, fileName: string): string {
  const pngFileName = fileName.replace(/\.jpe?g$/i, '.png');
  const useLocal = (typeof localStorage !== 'undefined' && 
    (localStorage.getItem('opt_useLocalFiles') === 'true' || localStorage.getItem('useLocalFiles') === 'true')) || 
    (import.meta.env && import.meta.env.VITE_USE_LOCAL_FILES === 'true');

  if (useLocal) {
    return `${LOCAL_BASE}day ${day}/hi res/${pngFileName}`;
  }

  return `${SUPABASE_BASE}rare_covers/day%20${day}/hi%20res/${encodeURIComponent(pngFileName)}`;
}

/**
 * Returns candidate URLs for high-resolution PNG downloads (Local <-> Supabase <-> JPG Fallback).
 */
export function getBombshellHiResCandidates(day: number, fileName: string): string[] {
  const pngFileName = fileName.replace(/\.jpe?g$/i, '.png');
  const primary = getBombshellHiResPngUrl(day, fileName);
  const rareUrl = `${SUPABASE_BASE}rare_covers/day%20${day}/hi%20res/${encodeURIComponent(pngFileName)}`;
  const legacyGirlUrl = `${SUPABASE_BASE}girl-covers/days/day%20${day}/hi%20res/${encodeURIComponent(pngFileName)}`;
  const localUrl = `${LOCAL_BASE}day ${day}/hi res/${pngFileName}`;
  const jpgUrl = getBombshellCoverUrl(day, fileName);

  const list = [primary];
  if (primary !== rareUrl) list.push(rareUrl);
  if (primary !== legacyGirlUrl) list.push(legacyGirlUrl);
  if (primary !== localUrl) list.push(localUrl);
  list.push(jpgUrl);

  return Array.from(new Set(list));
}

/**
 * Direct High-Resolution Master PNG Downloader.
 * Fetches original binary asset and triggers a native client download.
 */
export async function downloadBombshellHiResArtwork(day: number, fileName: string): Promise<boolean> {
  const pngFileName = fileName.replace(/\.jpe?g$/i, '.png');
  const candidates = getBombshellHiResCandidates(day, fileName);

  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `Day_${String(day).padStart(3, '0')}_${pngFileName.replace(/\s+/g, '_')}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      return true;
    } catch (e) {
      console.warn(`Could not fetch hi-res from candidate: ${url}`, e);
    }
  }

  // Fallback: window.open direct URL in a new window/tab
  const fallbackUrl = getBombshellHiResPngUrl(day, fileName);
  window.open(fallbackUrl, '_blank');
  return true;
}


/**
 * True when a card pulled from a regular (non-Bombshell) pack is a Bombshell,
 * i.e. the pack's extra-card bonus roll hit.
 */
export function isBombshellBonusCard(owned: OwnedCard, packIsBombshell: boolean): boolean {
  return !packIsBombshell && isBombshellCard(owned);
}
