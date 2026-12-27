import { getCurrentDay, getDailyClaimIndex, getDayIndex, getFeaturedDay } from '../utils/dayCalc';
import { cardSetOf, dailyCardId, gen1Label, gen1Number, isBoxTopper, weeklyCardId, weeklySongOf, getGen1CoverUrl, isGen1Card, isGen1CardId, type CardSet } from '../lib/gen1';
import {
  type Rarity, type ProofType, type UltraReward, type PackCategory, type PackSize,
} from '../utils/rarity';
import { getCoverUrlForRarity } from '../utils/rarityArtwork';
import {
  getBombshellCoverUrl, pickBombshellArtwork, isBombshellCard, getOwnBombshellCoverFile,
} from '../utils/bombshellCards';
import {
  getAdminConfig,
} from '../utils/adminConfig';
import { type BurnResult, addEchoToPool, burnCardToEcho } from '../utils/echoSystem';
import { supabase, STORAGE_BASE } from './supabaseClient';
import dayFileMap from '../game/day_file_map.json';
import staticCardCatalog from '../data/card_catalog.json';
import { sanitizeMediaUrl } from '../game/api';
import { resolveMediaUrls } from '../utils/resolveMediaUrls';
import { useVaultStore } from '../store/useVaultStore';
import { farcasterService } from './farcasterService';
import { getAudiusCard, parseAudiusCardId } from '../lib/audiusCardRegistry';

// ===== TYPES =====
export interface VaultCard {
  id: string;
  day: number;
  title: string;
  storageTitle: string;
  mood: 'light' | 'dark';
  rarity: Rarity;
  energy: number;
  valence: number;
  tempo: number;
  genre: string[];
  tags: string[];
  coverUrl: string;
  holographicUrl?: string;
  audioUrl: string;
  description: string;
  claimedCount: number;
  maxSupply: number;
  cardSet?: CardSet;
  coverArtwork?: string;
}

// Helper to resolve supabase / local paths based on day_file_map (Task 2B: shared utility)
function resolveUrls(r: Partial<ReleaseItem>, rarity?: Rarity | string): { audioUrl: string; coverUrl: string } {
  const raw = r as any;
  const dayNum = typeof r.day === 'string' ? parseInt(r.day, 10) : (r.day || 1);
  return resolveMediaUrls({
    day: dayNum,
    rawAudioUrl: r.storedAudioUrl || '',
    rawCoverUrl: r.coverArt || '',
    manifestAudioPath: raw?.manifestAudioPath,
    fileName: raw?.fileName,
    date: raw?.date,
    rarity: (rarity || raw?.rarity) as string | undefined,
  });
}

export function getSafeFallbackCard(cardId: string, rarity: Rarity): VaultCard {
  const dayMatch = cardId?.match(/(\d+)/);
  const dayNum = dayMatch ? parseInt(dayMatch[1], 10) : 1;
  const { audioUrl, coverUrl } = resolveUrls({
    day: dayNum,
    title: `Card ${cardId}`,
    storageTitle: `card-${cardId}`,
    mood: 'dark'
  }, rarity);
  return {
    id: cardId || 'unknown-card',
    day: dayNum || 1,
    title: `Card ${cardId || 'Unknown'}`,
    storageTitle: `card-${cardId || 'unknown'}`,
    mood: 'dark',
    rarity: rarity || 'common',
    energy: 0.5,
    valence: 0.5,
    tempo: 120,
    genre: [],
    tags: [],
    coverUrl: getCoverUrlForRarity(coverUrl, rarity),
    audioUrl,
    description: `Fallback representation for card ${cardId}`,
    claimedCount: 0,
    maxSupply: 100,
  };
}

/**
 * A weekly Audius contest card ('aud-<id>' / 'bombshell-aud-<id>'), or null for
 * any other id. These are not 365 days: day 0 keeps them out of every day lookup,
 * and their art comes from src/lib/audiusCardRegistry rather than the day pool.
 */
function audiusVaultCard(cardId: string, rarity?: Rarity | string): VaultCard | null {
  const parsed = parseAudiusCardId(cardId);
  if (!parsed) return null;
  const info = getAudiusCard(cardId);
  const r = ((rarity as Rarity) || (parsed.deluxe ? 'legendary' : 'rare')) as Rarity;
  return {
    id: cardId,
    day: 0,
    title: info ? (parsed.deluxe ? `${info.title} (Deluxe)` : info.title) : parsed.deluxe ? 'th3scr1b3 × Audius Deluxe card' : 'th3scr1b3 × Audius card',
    storageTitle: cardId,
    mood: 'dark',
    rarity: r,
    energy: 0.5,
    valence: 0.5,
    tempo: 120,
    genre: info?.genre ? [info.genre] : [],
    tags: ['audius'],
    coverUrl: info?.coverUrl || '/pim-logo.png',
    audioUrl: `https://api.audius.co/v1/tracks/${parsed.trackId}/stream?app_name=PIM`,
    description: info ? `th3scr1b3 × Audius · Weekly Top 5 · ${info.artist}` : 'th3scr1b3 × Audius · Weekly Top 5',
    claimedCount: 0,
    maxSupply: 0,
    cardSet: parsed.deluxe ? 'bombshell' : 'gen-0',
  };
}

/** The card of a weekly new song. It isn't one of the 365, so it never comes from the pool. */
export function weeklyVaultCard(cardId: string, rarity?: Rarity | string): VaultCard | null {
  const weekly = weeklySongOf(cardId);
  if (!weekly) return null;
  const { song, week } = weekly;
  const r = ((rarity as Rarity) || 'common') as Rarity;
  return {
    id: cardId, day: Number(cardId.slice(7)), title: song.title, storageTitle: song.slug, mood: song.mood ?? 'dark', rarity: r,
    energy: 0.5, valence: 0.5, tempo: 0, genre: [], tags: ['gen-1', 'weekly'],
    coverUrl: (isBoxTopper(Number(cardId.slice(7))) ? song.art?.poster : r === 'legendary' ? song.art?.legendary : r === 'common' ? song.art?.wide : song.art?.poster) || '/data/logos/gen1_back_bombshell.jpg',
    audioUrl: song.audio || '', description: `The new song of Gen 1, week ${week}.`, claimedCount: 0, maxSupply: 0, cardSet: 'gen-1',
  };
}

export function findCardWithFallback(
  pool: VaultCard[], 
  cardId: string, 
  rarity?: Rarity | string,
  isBombshell?: boolean,
  coverArtwork?: string
): VaultCard {
  const audius = audiusVaultCard(cardId, rarity);
  if (audius) return audius;
  const weekly = weeklyVaultCard(cardId, rarity);
  if (weekly) return weekly;
  if (!pool || pool.length === 0) {
    return getSafeFallbackCard(cardId, (rarity as Rarity) || 'common');
  }

  const normalizedId = cardId.replace(/^bombshell-/, 'card-');
  let found = pool.find(p => p.id === cardId || p.id === normalizedId);
  if (!found) {
    const dayMatch = cardId?.match(/(\d+)/);
    if (dayMatch) {
      const dNum = parseInt(dayMatch[1], 10);
      found = pool.find(p => p.day === dNum);
    }
  }

  const targetRarity = ((rarity as Rarity) || (found ? found.rarity : 'common')) as Rarity;
  const baseCard = found || pool[0] || getSafeFallbackCard(cardId, targetRarity);

  // Same song as the Gen 0 card, its own art. Until a cover is live the Gen 0 one stands in.
  if (isGen1CardId(cardId)) {
    return {
      ...baseCard,
      id: cardId,
      rarity: targetRarity,
      cardSet: 'gen-1',
      coverUrl: getGen1CoverUrl(baseCard.day, targetRarity) || getCoverUrlForRarity(baseCard.coverUrl, targetRarity),
    };
  }

  const isBombshellEffective = isBombshell || 
    cardId.startsWith('bombshell-') || 
    Boolean(coverArtwork && (coverArtwork.startsWith('lb day') || coverArtwork.startsWith('day '))) ||
    Boolean(coverArtwork);

  if (isBombshellEffective) {
    let resolvedCoverUrl = '';
    let resolvedArtworkFile = coverArtwork || '';

    if (resolvedArtworkFile) {
      resolvedCoverUrl = getBombshellCoverUrl(baseCard.day, resolvedArtworkFile);
    } else {
      const picked = pickBombshellArtwork(baseCard.day, targetRarity);
      resolvedCoverUrl = picked.coverUrl;
      resolvedArtworkFile = picked.fileName;
    }

    return {
      ...baseCard,
      id: cardId.startsWith('bombshell-') ? cardId : `bombshell-${baseCard.day}`,
      rarity: targetRarity,
      cardSet: 'bombshell',
      coverArtwork: resolvedArtworkFile,
      coverUrl: resolvedCoverUrl,
    };
  }

  return {
    ...baseCard,
    rarity: targetRarity,
    cardSet: 'gen-0',
    coverUrl: getCoverUrlForRarity(baseCard.coverUrl, targetRarity),
  };
}


export interface OwnedCard {
  id: string;
  cardId: string;
  card: VaultCard;
  source: string;
  claimedAt: string;
  cardSet?: CardSet;
  coverArtwork?: string;
  /** Special proof type if this pull was a proof */
  proof?: ProofType;
  /** Ultra hidden reward — revealed only on card back flip */
  ultraReward?: UltraReward;
  /** Blockchain tracking fields */
  blockchainStatus?: 'off-chain' | 'pending' | 'minted';
  mintHash?: string;
  fingerprint?: string;
  edition?: number;
  maxSupply?: number;
  /** Echo System fields */
  isEcho?: boolean;
  echoGeneration?: number;      // 0 = original, 1+ = echo
  echoSourceDay?: number;       // Day of the card that was burned to create this echo
}

/** Generate NFT-compatible metadata (OpenSea standard) */
export function generateCardMetadata(owned: OwnedCard) {
  const { card } = owned;
  const currentWorldDay = getCurrentDay();

  // 🔥 ORIGIN SYSTEM (NEW CORE)
  const isDailyDrop = owned.source === 'daily_claim';
  const releaseState = isDailyDrop ? "on_time" : "delayed";

  // 🔮 PROPHECY SUPPORT
  const timelineStatus = currentWorldDay >= card.day ? "resolved" : "pending";

  const isBombshell = isBombshellCard(owned);
  const isGen1 = isGen1Card(owned);
  const gen1 = isGen1 ? gen1Number(card.day) : null;
  const activeArtwork = owned.coverArtwork || card.coverArtwork || null;
  // card.coverUrl follows the player's preferred cover for the day; the metadata
  // image must be the art this copy was pulled with, matching Cover Variant.
  const ownArtwork = isBombshell ? getOwnBombshellCoverFile(owned) : null;
  const image = ownArtwork ? getBombshellCoverUrl(card.day, ownArtwork) : card.coverUrl;

  return {
    name: gen1 ? gen1Label(card.title, gen1) : `th3scr1b3's 365 Days of Light and Dark - PIM : th3v4ult - Day ${String(card.day).padStart(3, '0')} : ${card.title}${isBombshell ? ' [BOMBSHELL]' : ''}`,
    description: card.description || `TH3V4ULT ${isGen1 ? 'Gen 1' : isBombshell ? 'Bombshell Collection' : 'Gen 0 Archive'} - Day ${card.day} of 365.`,
    image,
    animation_url: card.audioUrl,
    external_url: `https://vault.th3scr1b3.art/card/${owned.id}`,
    attributes: [
      { trait_type: 'Day', value: card.day, display_type: 'number' },
      ...(gen1 ? [{ trait_type: 'Gen 1 Week', value: gen1.week, display_type: 'number' }, { trait_type: 'Gen 1 Day', value: `${gen1.day}${gen1.side}` }] : []),
      { trait_type: 'Rarity', value: card.rarity },
      { trait_type: 'Mood', value: card.mood },
      { trait_type: 'Card Set', value: isGen1 ? 'Gen-1' : isBombshell ? 'Bombshell' : 'Gen-0' },
      ...(activeArtwork ? [{ trait_type: 'Cover Variant', value: activeArtwork }] : []),
      { trait_type: 'Energy', value: Math.round(card.energy * 100), display_type: "boost_percentage" },
      { trait_type: 'Valence', value: Math.round(card.valence * 100), display_type: "boost_percentage" },
      { trait_type: 'Tempo', value: card.tempo, display_type: "number" },

      // Origin
      { trait_type: 'Origin', value: isDailyDrop ? "daily_drop" : "pack_rip" },
      { trait_type: 'Release State', value: releaseState },

      // Prophecy
      { trait_type: 'Timeline Status', value: timelineStatus },

      // Lifecycle
      { trait_type: 'Lifecycle', value: owned.isEcho ? 'echo' : 'original' },
      { trait_type: 'Echo Generation', value: owned.echoGeneration ?? 0, display_type: "number" },
      ...(owned.isEcho && owned.echoSourceDay ? [{ trait_type: 'Echo Source Day', value: owned.echoSourceDay, display_type: 'number' }] : []),

      // Source
      { trait_type: 'Source', value: owned.source },

      // Proof System
      { trait_type: 'Proof', value: owned.proof || 'none' },

      // Hidden Reward Flag
      { trait_type: 'Hidden Reward', value: owned.ultraReward ? owned.ultraReward.type : "none" },

      // Edition Tracking
      { trait_type: 'Edition', value: owned.edition || 1, display_type: "number" },
      { trait_type: 'Max Supply', value: owned.maxSupply || 50, display_type: "number" }
    ]
  };
}

export interface LeaderboardEntry {
  userId: string;
  displayName: string;
  totalCards: number;
  uniqueCards: number;
  rarityScore: number;
  rank: number;
}

// ===== RELEASE DATA TYPES (from th3scr1b3) =====
interface ReleaseItem {
  day: number | string;
  title: string;
  canonicalTitle?: string;
  storageTitle: string;
  mood: 'light' | 'dark';
  coverArt?: string;
  storedAudioUrl?: string;
  energy?: number | string;
  valence?: number | string;
  tempo?: number | string;
  genre?: string[] | string;
  tags?: string[] | string;
  description?: string;
}

interface ContentOverride {
  title?: string;
  info?: string;
}

// ===== CARD CACHE =====
let cardCache: VaultCard[] | null = null;
let cardFetchPromise: Promise<VaultCard[]> | null = null;

// Deterministic seeded RNG for consistent card traits
function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807 + 0) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Fetch all cards from release data (live th3scr1b3.art → local fallback → generated)
 * De-duplicates concurrent calls via Promise caching (M2 audit fix).
 */
export async function fetchAllCards(): Promise<VaultCard[]> {
  if (cardCache) return cardCache;
  if (cardFetchPromise) return cardFetchPromise;

  cardFetchPromise = (async () => {
    try {
      let catalog: any[] = [];
      try {
        const res = await fetch('/data/card_catalog.json');
        if (res.ok) {
          catalog = await res.json();
        }
      } catch {}

      if (!catalog || !Array.isArray(catalog) || catalog.length === 0) {
        catalog = staticCardCatalog as any[];
      }
      
      // Resolve URLs dynamically
      const cards: VaultCard[] = catalog.map(c => {
        const { audioUrl, coverUrl } = resolveUrls({
          day: c.day,
          title: c.title,
          storageTitle: c.storageTitle,
          mood: c.mood,
          coverArt: c.coverUrl,
          storedAudioUrl: c.audioUrl,
        }, c.rarity);
        return {
          ...c,
          claimedCount: 0,
          audioUrl,
          coverUrl
        };
      });
      
      cardCache = cards;
      return cards;
    } catch (err) {
      console.error('[Vault] Failed to load card catalog:', err);
      const fallbackCards = (staticCardCatalog as any[]).map(c => {
        const { audioUrl, coverUrl } = resolveUrls({
          day: c.day,
          title: c.title,
          storageTitle: c.storageTitle,
          mood: c.mood,
          coverArt: c.coverUrl,
          storedAudioUrl: c.audioUrl,
        }, c.rarity);
        return { ...c, claimedCount: 0, audioUrl, coverUrl };
      });
      cardCache = fallbackCards;
      return fallbackCards;
    } finally {
      cardFetchPromise = null;
    }
  })();

  return cardFetchPromise;
}

// ===== CARD QUERIES =====

export async function getCardByDay(day: number): Promise<VaultCard | null> {
  const all = await fetchAllCards();
  return all.find(c => c.day === day) || null;
}

/** The day's card as a drop. Today's is a Gen 1 card once Gen 1 is live. */
export async function getDropCard(day: number): Promise<VaultCard | null> {
  const card = await getCardByDay(day);
  const id = dailyCardId();
  if (!card || day !== getFeaturedDay() || !isGen1CardId(id)) return card;
  return findCardWithFallback([card], id, card.rarity);
}

/** Get only past cards (up to today) */
export async function getPastCards(): Promise<VaultCard[]> {
  const all = await fetchAllCards();
  const today = getCurrentDay();
  return all.filter(c => c.day <= today);
}

/** Get only future cards (after today) */
export async function getFutureCards(): Promise<VaultCard[]> {
  const all = await fetchAllCards();
  const today = getCurrentDay();
  return all.filter(c => c.day > today);
}

/** Get cards filtered by mood */
export async function getCardsByMood(mood: 'light' | 'dark'): Promise<VaultCard[]> {
  const past = await getPastCards();
  return past.filter(c => c.mood === mood);
}

/** Get cards for a specific month (1-indexed) */
export async function getCardsByMonth(month: number): Promise<VaultCard[]> {
  const past = await getPastCards();
  // Month 1 = Days 1-31, Month 2 = Days 32-59, etc.
  const monthStarts = [0, 1, 32, 60, 91, 121, 152, 182, 213, 244, 274, 305, 336];
  const monthEnds   = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 335, 365];
  const start = monthStarts[month] || 1;
  const end = monthEnds[month] || 31;
  return past.filter(c => c.day >= start && c.day <= end);
}

/** Get completed months (all days in the month have passed) */
export function getCompletedMonths(): number[] {
  const today = getCurrentDay();
  const monthEnds = [31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 335, 365];
  const completed: number[] = [];
  for (let i = 0; i < monthEnds.length; i++) {
    if (today >= monthEnds[i]) completed.push(i + 1);
  }
  return completed;
}

const MONTH_NAMES = ['', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export function getMonthName(month: number): string {
  return MONTH_NAMES[month] || `M${month}`;
}

/** Get unclaimed past day cards */
export async function getMissedCards(): Promise<VaultCard[]> {
  const past = await getPastCards();
  return past;
}

// ===== DAILY CLAIM =====

export async function hasClaimedToday(day: number): Promise<boolean> {
  const { data } = await supabase.auth.getUser();
  if (!data?.user) return false;
  const { data: profile } = await supabase.from('profiles').select('last_claim_day').eq('id', data.user.id).single();
  return (profile?.last_claim_day || 0) >= (getDailyClaimIndex(day) ?? getDayIndex());
}

export async function hasClaimedFreePackToday(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getUser();
    if (!data?.user) return false;
    const { data: profile } = await supabase.from('profiles').select('last_free_pack_day').eq('id', data.user.id).single();
    return (profile?.last_free_pack_day || 0) >= getDayIndex();
  } catch { return false; }
}

export async function claimDailyCard(day: number): Promise<OwnedCard | null> {
  const claimIndex = getDailyClaimIndex(day);
  if (claimIndex === null) return null; // only today's card can be claimed
  try {
    const { data: result, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'claimDailyDrop', payload: { day: claimIndex } }
    });
    if (error) {
      console.error('[vaultService] claimDailyDrop invoke error:', error);
      return null;
    }
    if (!result?.success) {
      console.warn('[vaultService] claimDailyDrop error:', result?.error || result);
      return null;
    }

    const pool = await fetchAllCards();
    const parent = findCardWithFallback(pool, result.card.card_id, result.card.rarity);

    // Broadcast claim live to all connected users
    import('../hooks/useLiveClaimCount').then(m => m.broadcastClaim(day)).catch(() => {});

    return {
      id: result.card.id || crypto.randomUUID(),
      cardId: parent.id,
      card: { ...parent, rarity: result.card.rarity },
      source: 'daily_claim',
      claimedAt: new Date().toISOString(),
      edition: result.card.edition,
      maxSupply: result.card.max_supply,
      proof: result.card.proof,
      ultraReward: result.card.ultra_reward,
      blockchainStatus: result.card.blockchain_status,
      fingerprint: result.card.fingerprint
    };
  } catch (err) {
    console.error('[vaultService] claimDailyCard exception:', err);
    return null;
  }
}

/** Claim this week's new song: one card per player. Throws with the server's reason. */
export async function claimWeeklySong(week: number): Promise<OwnedCard> {
  const { data, error } = await supabase.functions.invoke('vault-engine', { body: { action: 'claimWeeklySong', payload: { week } } });
  if (error || !data?.success) {
    const body = await (error as { context?: Response } | null)?.context?.json?.().catch(() => null);
    throw new Error(data?.error || body?.error || 'Could not claim the card. Please try again.');
  }
  const c = data.card;
  const card = weeklyVaultCard(weeklyCardId(week), c.rarity)!;
  return { id: c.id, cardId: card.id, card, source: 'weekly_claim', claimedAt: c.claimed_at, edition: c.edition, maxSupply: c.max_supply, cardSet: 'gen-1' };
}

/** localStorage flag for a guest's claimed drop. Gen 1 repeats the days, so it gets its own flags. */
export function guestClaimKey(day: number): string {
  const index = getDailyClaimIndex(day);
  const isGen1 = index !== null && isGen1CardId(dailyCardId(index));
  return `guest_daily_claimed_${isGen1 ? 'genone_' : ''}day_${day}`;
}

// ===== SILENT GUEST DAILY CARD CLAIM (For Hero Funnel & Unauthenticated Users) =====
export async function silentClaimGuestDailyCard(day: number): Promise<OwnedCard | null> {
  try {
    // 1. Spun up / temp guest wallet address
    let guestAddress = localStorage.getItem('guest_wallet_address');
    const isNewGuest = !guestAddress;
    if (!guestAddress) {
      guestAddress = '0x' + Array.from(crypto.getRandomValues(new Uint8Array(20))).map(b => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('guest_wallet_address', guestAddress);
    }



    // Only today's card can be a Gen 1 card; an older day is always its Gen 0 card.
    const claimIndex = getDailyClaimIndex(day);
    const dropId = claimIndex === null ? `day_${day}` : dailyCardId(claimIndex);
    const isGen1Drop = isGen1CardId(dropId);
    const claimKey = guestClaimKey(day);
    const localCollection: OwnedCard[] = JSON.parse(localStorage.getItem('guest_vault_collection') || '[]');
    
    // Check if card for this day was already claimed or exists in guest collection
    const existing = localCollection.find(c => c && isGen1Card(c) === isGen1Drop && (c.cardId === `day_${day}` || (c.card && c.card.day === day) || c.id.includes(`day_${day}`)));
    if (existing || localStorage.getItem(claimKey) === 'true') {
      console.log(`[Silent Claim] Day ${day} card already owned in temp wallet (${guestAddress}). Skipping duplicate mint.`);
      return existing || null;
    }

    // 2. Call vault-engine to register guest claim & increment global_supply
    let rolledRarity = 'common';
    let edition = 1;
    let maxSupply = 100;
    try {
      const { data: result, error: rpcErr } = await supabase.functions.invoke('vault-engine', {
        body: { action: 'claimGuestDailyDrop', payload: { day: claimIndex ?? day, guestAddress } }
      });
      if (!rpcErr && result?.success && result.card) {
        rolledRarity = result.card.rarity || 'common';
        edition = result.card.edition || 1;
        maxSupply = result.card.max_supply || 100;
      }
    } catch (engineErr) {
      console.warn('[Silent Claim] vault-engine claimGuestDailyDrop invocation failed, using local fallback:', engineErr);
    }

    // 3. Fetch card pool metadata for Day level
    const pool = await fetchAllCards();
    const parent = findCardWithFallback(pool, dropId, rolledRarity);

    const guestCard: OwnedCard = {
      id: `guest_card_${isGen1Drop ? 'genone_' : ''}day_${day}_${Date.now()}`,
      cardId: parent.id,
      card: { ...parent, rarity: rolledRarity },
      source: 'daily_claim',
      claimedAt: new Date().toISOString(),
      edition: edition,
      maxSupply: maxSupply,
      proof: null,
      ultraReward: null,
      blockchainStatus: 'off-chain',
      fingerprint: `0xGUEST_${day}_${Date.now()}`
    };

    localCollection.push(guestCard);
    localStorage.setItem('guest_vault_collection', JSON.stringify(localCollection));
    localStorage.setItem(claimKey, 'true');

    // Broadcast claim live to all connected users
    import('../hooks/useLiveClaimCount').then(m => m.broadcastClaim(day)).catch(() => {});

    console.log(`[Silent Claim] Successfully claimed Day ${day} card into temp guest wallet (${guestAddress}):`, parent.title);
    return guestCard;
  } catch (err) {
    console.warn(`[Silent Claim] Error claiming Day ${day} guest card:`, err);
    return null;
  }
}

// ===== PACK PURCHASE =====
/** Why the most recent purchasePack call returned no cards ('' when it succeeded). */
let lastPurchasePackError = '';
export function getLastPurchasePackError(): string {
  return lastPurchasePackError;
}
/** Whether the server verified the most recent gameplay-reward purchasePack against its run. */
let lastPurchasePackVerified = false;
export function getLastPurchasePackVerified(): boolean {
  return lastPurchasePackVerified;
}

/**
 * @param rewardRecordId gameplay reward only: id of the run's gameplay_records row (written
 *   through submit_score). The server verifies the run earned the tier, pays each tier once
 *   per song, and skips the daily pack caps for it.
 */
export async function purchasePack(category: PackCategory, size: PackSize = 'single', sessionId?: string, txHash?: string, isGameplayReward?: boolean, rewardRecordId?: string, reward?: { type: 'campaign'; month: number; milestone: number }): Promise<OwnedCard[]> {
  lastPurchasePackError = '';
  lastPurchasePackVerified = false;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Not authenticated');

    const edgePackType = (category as string) === 'bombshell_token' ? 'bombshell' : category;
    const { data: result, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'purchasePack', payload: { packType: edgePackType, size, sessionId, txHash, isGameplayReward, rewardRecordId, reward } },
    });

    if (error || !result?.success) {
      let detailedError = error?.message;
      if (error && typeof error === 'object' && 'context' in error) {
        try {
          const res = error.context as Response;
          if (res && res.json) {
            const body = await res.json();
            if (body && body.error) detailedError = body.error;
          }
        } catch (e) {
          console.error("Failed to parse edge function error response", e);
        }
      }

      const errMsg = detailedError || result?.error || 'Unknown Crash';
      console.warn('[purchasePack] Edge Function returned error:', errMsg);
      lastPurchasePackError = errMsg;
      return [];
    }

    lastPurchasePackVerified = result?.verifiedReward === true;

    if (typeof result?.remainingTokens === 'number') {
      try {
        localStorage.setItem('pim_token_balance', String(result.remainingTokens));
        const { useVaultStore } = await import('../store/useVaultStore');
        useVaultStore.setState({ tokenBalance: result.remainingTokens });
      } catch {}
    }

    const rawCards = result.cards || [];
    const pool = await fetchAllCards();

    return rawCards.map((c: any) => {
      const isBombshell = isBombshellCard(c) || (typeof category === 'string' && category.toLowerCase().includes('bombshell'));
      const coverArtwork = c.cover_artwork || c.coverArtwork || c.fingerprint || (c.proof && typeof c.proof === 'object' ? c.proof.cover_artwork : undefined);
      const parent = findCardWithFallback(pool, c.card_id, c.rarity, isBombshell, coverArtwork);
      const sanitizedProof = (typeof c.proof === 'string' && (c.proof === 'proof_of_first' || c.proof === 'proof_of_listen')) ? c.proof : null;

      return {
        id: c.id || crypto.randomUUID(),
        cardId: parent.id,
        card: { ...parent, rarity: c.rarity, cardSet: cardSetOf(c, isBombshell) },
        source: c.source || `pack_${category}`,
        cardSet: cardSetOf(c, isBombshell),
        coverArtwork: parent.coverArtwork,
        claimedAt: c.claimed_at || new Date().toISOString(),
        edition: c.edition,
        maxSupply: c.max_supply,
        isEcho: c.is_echo,
        echoGeneration: c.echo_generation,
        echoSourceDay: c.echo_source_day,
        proof: sanitizedProof,
        ultraReward: c.ultra_reward,
        blockchainStatus: c.blockchain_status,
        fingerprint: c.fingerprint
      };
    });
  } catch (e) {
    console.error('Purchase error:', e);
    lastPurchasePackError = e instanceof Error ? e.message : String(e);
    return [];
  }
}

/** Map vault_collections rows returned by vault-engine into OwnedCards. */
async function mapEdgeCards(rawCards: any[]): Promise<OwnedCard[]> {
  const pool = await fetchAllCards();
  return rawCards.map((c: any) => {
    const isBombshell = isBombshellCard(c);
    const coverArtwork = c.cover_artwork || c.coverArtwork || (c.proof && typeof c.proof === 'object' ? c.proof.cover_artwork : undefined) || c.fingerprint;
    const parent = findCardWithFallback(pool, c.card_id, c.rarity, isBombshell, coverArtwork);
    return {
      id: c.id || crypto.randomUUID(),
      cardId: parent.id,
      card: { ...parent, rarity: c.rarity, cardSet: cardSetOf(c, isBombshell) },
      source: c.source,
      cardSet: cardSetOf(c, isBombshell),
      coverArtwork: parent.coverArtwork,
      claimedAt: c.claimed_at,
      edition: c.edition,
      maxSupply: c.max_supply,
      isEcho: c.is_echo,
      echoGeneration: c.echo_generation,
      echoSourceDay: c.echo_source_day,
      proof: c.proof,
      ultraReward: c.ultra_reward,
      blockchainStatus: c.blockchain_status,
      fingerprint: c.fingerprint,
    };
  });
}

// ===== STRIPE CHECKOUT =====

/**
 * Safely navigates to Stripe Checkout URL.
 * Inside Farcaster / Warpcast or iframes, routes through farcasterService.openUrl (sdk.actions.openUrl)
 * to open Stripe in an external browser sheet and bypass iframe sandbox & X-Frame-Options SAMEORIGIN blocking.
 * In standalone browsers, navigates via standard window.location.href.
 */
export async function redirectToStripeCheckout(checkoutUrl: string): Promise<void> {
  const isInsideIframe = typeof window !== 'undefined' && window.self !== window.top;
  if (farcasterService.isFarcaster() || isInsideIframe) {
    await farcasterService.openUrl(checkoutUrl);
  } else {
    window.location.href = checkoutUrl;
  }
}

export async function createStripeCheckoutSession(
  category: PackCategory,
  size: PackSize = 'single'
): Promise<{ success: boolean; checkoutUrl?: string; sessionId?: string; error?: string }> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Authentication required: Please connect or sign in first');

    const { data: result, error } = await supabase.functions.invoke('vault-engine', {
      body: {
        action: 'createStripeCheckoutSession',
        payload: {
          category,
          size,
          origin: window.location.origin,
        },
      },
    });

    if (error || !result?.success) {
      const errMsg = (await extractDetailedError(error)) || result?.error || 'Failed to create Stripe Checkout session';
      console.error('Stripe Checkout Error:', errMsg);
      return { success: false, error: errMsg };
    }

    return {
      success: true,
      checkoutUrl: result.checkoutUrl,
      sessionId: result.sessionId,
    };
  } catch (err: any) {
    console.error('Stripe checkout error:', err);
    return { success: false, error: err.message || 'Payment initiation failed' };
  }
}

// ===== BONUS CLAW PULLS =====
// A pull is one drop of the bonus claw. Pulls come from bonus codes (redeem_claw_code, SQL)
// or a 99¢ Stripe checkout (vault-engine). Spending a pull and minting the grabbed pack
// happen together in vault-engine's clawPull action. See
// supabase/migrations/20261104090000_claw_pulls.sql.

export const CLAW_PULL_PRICE = '$0.99';

export async function getClawCredits(): Promise<number> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return 0;
    const { data, error } = await supabase.rpc('get_claw_credits');
    if (error) throw error;
    return typeof data === 'number' ? data : 0;
  } catch (err) {
    console.warn('Claw credits unavailable:', err);
    return 0;
  }
}

const CLAW_CODE_ERRORS: Record<string, string> = {
  NOT_SIGNED_IN: 'Sign in to use a claw code.',
  INVALID_CODE: 'That code isn’t a claw code.',
  EXPIRED: 'That code has expired.',
  USED_UP: 'That code has been used up.',
  ALREADY_REDEEMED: 'You’ve already used that code.',
};

export async function redeemClawCode(code: string): Promise<{ success: boolean; pulls?: number; credits?: number; error?: string }> {
  try {
    const { data, error } = await supabase.rpc('redeem_claw_code', { p_code: code });
    if (error) throw error;
    if (!data?.success) return { success: false, error: CLAW_CODE_ERRORS[data?.error] || 'That code didn’t work.' };
    return { success: true, pulls: data.pulls, credits: data.credits };
  } catch (err: any) {
    console.error('Claw code error:', err);
    return { success: false, error: err?.message || 'That code didn’t work.' };
  }
}

export async function createClawPullCheckout(): Promise<{ success: boolean; checkoutUrl?: string; error?: string }> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Sign in first');
    const { data: result, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'createClawPullCheckout', payload: { origin: window.location.origin } },
    });
    if (error || !result?.success) {
      return { success: false, error: (await extractDetailedError(error)) || result?.error || 'Checkout didn’t open' };
    }
    return { success: true, checkoutUrl: result.checkoutUrl };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Checkout didn’t open' };
  }
}

/** Called when Stripe sends the player back. Credits the pull once; safe to call again. */
export async function verifyClawPullCheckout(sessionId: string): Promise<{ success: boolean; credits?: number; error?: string }> {
  try {
    const { data: result, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'verifyClawPullCheckout', payload: { sessionId } },
    });
    if (error || !result?.success) {
      return { success: false, error: (await extractDetailedError(error)) || result?.error || 'Payment not confirmed' };
    }
    return { success: true, credits: result.credits };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Payment not confirmed' };
  }
}

export type ClawPullResult =
  | { status: 'won'; cards: OwnedCard[]; credits: number; prize?: { category: string; size: string } }
  | { status: 'slipped'; credits: number }
  | { status: 'no_credits' }
  | { status: 'error'; error: string };

/**
 * Spend one pull. vault-engine rolls the prize itself and returns it as `prize`; the
 * request id is retained across failures; retrying never spends a second pull.
 */
export async function clawPull(): Promise<ClawPullResult> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { status: 'error', error: 'Not authenticated' };
    const pendingKey = `pim_claw_pending_${user.id}`;
    const requestId = localStorage.getItem(pendingKey) || crypto.randomUUID();
    localStorage.setItem(pendingKey, requestId);
    const { data: result, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'clawPull', payload: { requestId } },
    });
    if (error || !result?.success) {
      if (result?.error === 'NO_CLAW_CREDITS') return { status: 'no_credits' };
      const msg = (await extractDetailedError(error)) || result?.error || 'The claw jammed';
      if (/NO_CLAW_CREDITS/.test(msg)) return { status: 'no_credits' };
      return { status: 'error', error: msg };
    }
    if (!result.won) { localStorage.removeItem(pendingKey); return { status: 'slipped', credits: result.credits ?? 0 }; }
    const prize = result.prize?.packType ? { category: String(result.prize.packType), size: String(result.prize.size || 'single') } : undefined;
    const cards = await mapEdgeCards(result.cards || []);
    localStorage.removeItem(pendingKey);
    return { status: 'won', cards, credits: result.credits ?? 0, prize };
  } catch (err: any) {
    return { status: 'error', error: err?.message || 'The claw jammed' };
  }
}

export interface StripeVerificationOutcome {
  success: boolean;
  isTokenBundle?: boolean;
  tokenAmount?: number;
  newBalance?: number;
  cards: OwnedCard[];
}

export async function verifyStripeSessionDetailed(
  sessionId: string,
  category?: PackCategory,
  size?: PackSize
): Promise<StripeVerificationOutcome> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Not authenticated');

    const { data: result, error } = await supabase.functions.invoke('vault-engine', {
      body: {
        action: 'verifyStripeSession',
        payload: { sessionId, category, size },
      },
    });

    if (error || !result?.success) {
      const errMsg = (await extractDetailedError(error)) || result?.error || 'Failed to verify payment';
      console.error('Stripe Verification Error:', errMsg);
      return { success: false, cards: [] };
    }

    if (result.isTokenBundle) {
      return {
        success: true,
        isTokenBundle: true,
        tokenAmount: result.tokenAmount,
        newBalance: result.newBalance,
        cards: [],
      };
    }

    const cards = await mapEdgeCards(result.cards || []);

    return {
      success: true,
      cards,
    };
  } catch (err) {
    console.error('Stripe session verification error:', err);
    return { success: false, cards: [] };
  }
}

export async function verifyStripeSession(
  sessionId: string,
  category?: PackCategory,
  size?: PackSize
): Promise<OwnedCard[]> {
  const res = await verifyStripeSessionDetailed(sessionId, category, size);
  return res.cards;
}

async function extractDetailedError(error: any) {
  if (!error) return null;
  if (typeof error === 'object' && 'context' in error) {
    try {
      const res = error.context as Response;
      if (res && res.json) {
        const body = await res.json();
        if (body && body.error) return body.error;
      }
    } catch {}
  }
  return error.message;
}

// ===== TOKEN SYSTEM =====

export async function sellCard(ownedCard: OwnedCard): Promise<BurnResult> {
  try {
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: {
        action: 'burnCard',
        payload: {
          cardOwnedId: ownedCard.id,
          sourceTitle: ownedCard.card.title,
          sourceMood: ownedCard.card.mood,
          energy: ownedCard.card.energy,
          valence: ownedCard.card.valence,
          tempo: ownedCard.card.tempo
        }
      }
    });

    if (!error && data?.success) {
      const tokensEarned = data.tokensEarned || 0;
      const { useVaultStore } = await import('../store/useVaultStore');
      if (tokensEarned > 0) {
        await useVaultStore.getState().addTokens(tokensEarned);
      }
      if (data.willEcho && data.echoCard) {
        addEchoToPool(data.echoCard);
      }
      useVaultStore.getState().incrementBurns(1, ownedCard.isEcho);
      useVaultStore.getState().removeFromCollection(ownedCard.id);

      return {
        tokensEarned,
        echoCreated: data.willEcho || false,
        echoGeneration: data.echoGen || undefined,
        echoRarity: data.echoCard?.echo_rarity || undefined
      };
    }
  } catch (e) {
    console.warn('Backend burn failed, using client burn fallback:', e);
  }

  // Client Fallback for Temporary Wallets / Guest Users / Offline / Mock Cards
  const rarity = ownedCard.card.rarity || 'common';
  const baseBurnValues: Record<string, number> = {
    common: 3,
    uncommon: 10,
    rare: 30,
    legendary: 80,
    mythic: 200
  };
  const baseVal = baseBurnValues[rarity] || 3;
  const burnRes = burnCardToEcho(
    {
      id: ownedCard.card.id,
      day: ownedCard.card.day,
      title: ownedCard.card.title,
      mood: ownedCard.card.mood,
      rarity: ownedCard.card.rarity,
      coverUrl: ownedCard.card.coverUrl,
      audioUrl: ownedCard.card.audioUrl,
      energy: ownedCard.card.energy,
      valence: ownedCard.card.valence,
      tempo: ownedCard.card.tempo,
      genre: ownedCard.card.genre || [],
      tags: ownedCard.card.tags || [],
    },
    baseVal,
    ownedCard.echoGeneration || 0
  );

  try {
    const { useVaultStore } = await import('../store/useVaultStore');
    await useVaultStore.getState().addTokens(burnRes.tokensEarned);
    useVaultStore.getState().incrementBurns(1, ownedCard.isEcho);
    useVaultStore.getState().removeFromCollection(ownedCard.id);
  } catch (err) {
    console.error('Error applying client fallback burn tokens:', err);
  }

  return burnRes;
}

/** Batch burn multiple cards sequentially. Max 50 per batch. */
export async function sellCards(
  cards: OwnedCard[],
  onProgress?: (completed: number, total: number, result: BurnResult) => void
): Promise<{ results: BurnResult[]; totalTokens: number; totalEchoes: number; failed: number }> {
  const batch = cards.slice(0, 50); // Cap at 50
  const results: BurnResult[] = [];
  let totalTokens = 0;
  let totalEchoes = 0;
  let failed = 0;

  for (let i = 0; i < batch.length; i++) {
    const result = await sellCard(batch[i]);
    results.push(result);
    totalTokens += result.tokensEarned;
    if (result.echoCreated) totalEchoes++;
    if (result.tokensEarned === 0) failed++;
    onProgress?.(i + 1, batch.length, result);
  }

  return { results, totalTokens, totalEchoes, failed };
}

/** Buy a Vault Pack (or Bombshell Pack) using tokens (cost from admin config) */
export async function buyTokenPack(packType: 'vault_token' | 'bombshell_token' = 'vault_token', size: PackSize = 'single'): Promise<OwnedCard[] | 'insufficient'> {
  try {
    // Map 'bombshell_token' to 'bombshell' for edge function compatibility.
    // The deployed edge function expects 'bombshell' (without sessionId) to evaluate multi-card tier counts and token deductions (100 * count).
    const edgePackType = packType === 'bombshell_token' ? 'bombshell' : packType;
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'purchasePack', payload: { packType: edgePackType, size } }
    });

    if (error || !data?.success) {
      const detailedError = await extractDetailedError(error) || data?.error;
      if (detailedError === 'Insufficient V⚡' || detailedError?.includes?.('Insufficient')) return 'insufficient';

      console.error('================================================');
      console.error(`🔥 TOKEN PACK ERROR [${packType}] 🔥`);
      console.error(detailedError || 'Unknown error');
      console.error('================================================');
      return [];
    }

    if (typeof data?.remainingTokens === 'number') {
      try {
        localStorage.setItem('pim_token_balance', String(data.remainingTokens));
        const { useVaultStore } = await import('../store/useVaultStore');
        useVaultStore.setState({ tokenBalance: data.remainingTokens });
      } catch {}
    }

    const rawCards = data.cards || [];
    console.log(`[buyTokenPack] Received ${rawCards.length} cards for packType=${packType} (edgePackType=${edgePackType}), size=${size}`);
    const pool = await fetchAllCards();

    return rawCards.map((c: any) => {
      const isBombshell = isBombshellCard(c) || packType === 'bombshell_token' || packType === 'bombshell';
      const coverArtwork = c.cover_artwork || c.coverArtwork || c.fingerprint || (c.proof && typeof c.proof === 'object' ? c.proof.cover_artwork : undefined);
      const parent = findCardWithFallback(pool, c.card_id, c.rarity, isBombshell, coverArtwork);
      const sanitizedProof = (typeof c.proof === 'string' && (c.proof === 'proof_of_first' || c.proof === 'proof_of_listen')) ? c.proof : null;
      return {
        id: c.id || crypto.randomUUID(),
        cardId: parent.id,
        card: { ...parent, rarity: c.rarity, cardSet: cardSetOf(c, isBombshell) },
        source: c.source || packType,
        cardSet: cardSetOf(c, isBombshell),
        coverArtwork: parent.coverArtwork,
        claimedAt: c.claimed_at || new Date().toISOString(),
        edition: c.edition || 1,
        maxSupply: c.max_supply || 100,
        isEcho: c.is_echo,
        echoGeneration: c.echo_generation,
        echoSourceDay: c.echo_source_day,
        proof: sanitizedProof,
        ultraReward: c.ultra_reward,
        blockchainStatus: c.blockchain_status,
        fingerprint: c.fingerprint
      };
    });
  } catch (e) {
    console.error('Purchase error:', e);
    return [];
  }
}

/** Buy Bombshell Pull using tokens (100 V⚡ per card) */
export async function buyBombshellTokenPack(size: PackSize = 'single'): Promise<OwnedCard[] | 'insufficient'> {
  return buyTokenPack('bombshell_token', size);
}

export function getBombshellTokenPackCost(size: PackSize = 'single'): number {
  const mult = size === 'fifty' ? 50 : size === 'twentyfive' ? 25 : size === 'ten' ? 10 : size === 'five' ? 5 : size === 'double' ? 2 : 1;
  return 100 * mult;
}

export function getTokenPackCost(): number {
  return getAdminConfig().tokenPackCost ?? 275;
}

/** Purchase a V⚡ Token Bundle via Coinbase Smart Wallet / Base crypto */
export async function buyTokenBundleWithCrypto(
  size: PackSize,
  tokenAmount: number,
  txHash: string
): Promise<{ success: boolean; tokenAmount: number }> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Not authenticated');

    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: {
        action: 'creditCryptoTokenBundle',
        payload: { size, tokenAmount, txHash },
      },
    });

    if (error || !data?.success) {
      const errMsg = (await extractDetailedError(error)) || data?.error || 'Failed to credit token bundle';
      throw new Error(errMsg);
    }

    return { success: true, tokenAmount: data.tokenAmount || tokenAmount };
  } catch (err: any) {
    console.error('buyTokenBundleWithCrypto error:', err);
    throw err;
  }
}

// ===== V2 TOKEN SINKS =====

/** Targeted Pull — choose a specific day (released only), costs 275 V⚡ */
export async function targetedPull(day: number): Promise<OwnedCard | null> {
  const currentWorldDay = getCurrentDay();
  if (day > currentWorldDay) {
    alert(`Day ${day} hasn't dropped yet. Targeted Pull covers Day 1–${currentWorldDay}. Future days need a Prophecy Pull.`);
    return null;
  }
  try {
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'targetedPull', payload: { day } }
    });
    if (error || !data?.success) {
      console.error('Targeted pull failed:', data?.error);
      if (data?.error) alert(`Error: ${data.error}`);
      return null;
    }
    const pool = await fetchAllCards();
    const parent = findCardWithFallback(pool, data.card.card_id, data.card.rarity);
    return {
      id: data.card.id || crypto.randomUUID(), cardId: parent.id,
      card: { ...parent, rarity: data.card.rarity },
      source: 'targeted_pull', claimedAt: data.card.claimed_at,
      edition: data.card.edition, maxSupply: data.card.max_supply,
      proof: data.card.proof,
      blockchainStatus: data.card.blockchain_status,
      fingerprint: data.card.fingerprint
    };
  } catch (e) { console.error('Targeted pull error:', e); return null; }
}

/** Rarity Upgrade — upgrade +1 tier, costs 150 V⚡ */
export async function upgradeRarity(cardOwnedId: string): Promise<{ success: boolean; oldRarity?: string; newRarity?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'rarityUpgrade', payload: { cardOwnedId } }
    });
    if (error || !data?.success) {
      if (data?.error) alert(`Error: ${data.error}`);
      return { success: false };
    }
    return { success: true, oldRarity: data.oldRarity, newRarity: data.newRarity };
  } catch (e) { console.error('Upgrade error:', e); return { success: false }; }
}

/** Duplicate Fusion — combine 3 identical cards into 1 upgraded */
export async function fuseDuplicates(cardIds: string[]): Promise<OwnedCard | null> {
  try {
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'duplicateFusion', payload: { cardIds } }
    });
    if (error || !data?.success) {
      if (data?.error) alert(`Error: ${data.error}`);
      return null;
    }
    const pool = await fetchAllCards();
    const parent = findCardWithFallback(pool, data.fusedCard.card_id, data.fusedCard.rarity);
    return {
      id: data.fusedCard.id || crypto.randomUUID(), cardId: parent.id,
      card: { ...parent, rarity: data.fusedCard.rarity },
      source: 'fusion', claimedAt: data.fusedCard.claimed_at,
      edition: data.fusedCard.edition, maxSupply: data.fusedCard.max_supply,
      blockchainStatus: data.fusedCard.blockchain_status,
      fingerprint: data.fusedCard.fingerprint
    };
  } catch (e) { console.error('Fusion error:', e); return null; }
}

/** Redeem an invite code (RC1) */
export async function redeemInviteCode(code: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'redeemInviteCode', payload: { code } }
    });
    return !error && data?.valid === true;
  } catch { return false; }
}

/** Redeem a bonus/promo code */
export async function redeemBonusCode(code: string): Promise<{ success: boolean; rewardType?: string; rewardValue?: string; result?: any; error?: string }> {
  const cleanCode = code.trim().toLowerCase();
  if (cleanCode === 'povredeem') {
    localStorage.setItem('opt_unlocked_pov', 'true');
    try {
      const { useVaultStore } = await import('../store/useVaultStore');
      useVaultStore.getState().updateCheats({ povChanger: true });
    } catch {}
    window.dispatchEvent(new Event('cheat_code_activated'));
    return {
      success: true,
      rewardType: 'cheat_code',
      rewardValue: 'CAMERA VIEWS UNLOCKED',
      result: { success: true }
    };
  }

  if (cleanCode === 'masterredeem' || cleanCode === 'chartredeem' || cleanCode === 'editionredeem') {
    localStorage.setItem('opt_unlocked_chart_editions', 'true');
    try {
      const { useVaultStore } = await import('../store/useVaultStore');
      useVaultStore.getState().updateCheats({ chartEditions: true });
    } catch {}
    window.dispatchEvent(new Event('cheat_code_activated'));
    return {
      success: true,
      rewardType: 'cheat_code',
      rewardValue: 'MASTER CHART EDITIONS UNLOCKED',
      result: { success: true }
    };
  }

  if (cleanCode === 'idnoclip' || cleanCode === 'iddqd') {
    const key = cleanCode === 'idnoclip' ? 'opt_unlocked_noclip' : 'opt_unlocked_iddqd';
    localStorage.setItem(key, 'true');
    window.dispatchEvent(new Event('cheat_code_activated'));
    return {
      success: true,
      rewardType: 'cheat_code',
      rewardValue: cleanCode,
      result: { success: true }
    };
  }

  if (cleanCode === 'stunnerofthemonthunlock' || cleanCode === 'freebstella') {
    return {
      success: true,
      rewardType: 'age_gate_required',
      rewardValue: cleanCode,
      result: { success: true }
    };
  }

  try {
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'redeemBonusCode', payload: { code } }
    });
    if (error || !data?.success) {
      const detailedError = await extractDetailedError(error) || data?.error || 'Unknown validation failure';
      return { success: false, error: detailedError };
    }
    if (data?.success) {
      try {
        const { useVaultStore } = await import('../store/useVaultStore');
        const store = useVaultStore.getState();

        if (data.rewardType === 'tokens') {
          const tokenAmt = parseInt(data.rewardValue, 10) || 0;
          const remainingTokens = typeof data.result?.remainingTokens === 'number'
            ? data.result.remainingTokens
            : (store.tokenBalance + tokenAmt);
          useVaultStore.setState({ tokenBalance: remainingTokens });
          try {
            localStorage.setItem('pim_token_balance', String(remainingTokens));
          } catch {}
        } else if (data.rewardType === 'background_skin') {
          if (data.rewardValue) {
            useVaultStore.setState((s) => ({
              unlockedSkins: Array.from(new Set([...s.unlockedSkins, data.rewardValue]))
            }));
          }
        } else if (data.rewardType === 'card' && data.result?.card) {
          const pool = await fetchAllCards();
          const c = data.result.card;
          const isBombshell = isBombshellCard(c);
          const coverArtwork = c.cover_artwork || c.coverArtwork || (c.proof && typeof c.proof === 'object' ? c.proof.cover_artwork : undefined) || c.fingerprint;
          const parent = findCardWithFallback(pool, c.card_id, c.rarity, isBombshell, coverArtwork);
          const mappedCard: OwnedCard = {
            id: c.id || crypto.randomUUID(),
            cardId: parent.id,
            card: { ...parent, rarity: c.rarity, cardSet: cardSetOf(c, isBombshell) },
            cardSet: cardSetOf(c, isBombshell),
            coverArtwork: parent.coverArtwork,
            source: c.source || 'promo_code',
            claimedAt: c.claimed_at || new Date().toISOString(),
            edition: c.edition || 1,
            maxSupply: c.max_supply || 1000,
            isEcho: !!c.is_echo,
            echoGeneration: c.echo_generation,
            echoSourceDay: c.echo_source_day,
            proof: c.proof,
            ultraReward: c.ultra_reward,
            blockchainStatus: c.blockchain_status || 'offchain',
            fingerprint: c.fingerprint
          };
          store.addToCollection([mappedCard]);
        } else if (data.rewardType === 'pack' && data.result?.cards) {
          const pool = await fetchAllCards();
          const mappedCards: OwnedCard[] = data.result.cards.map((c: any) => {
            const isBombshell = isBombshellCard(c);
            const coverArtwork = c.cover_artwork || c.coverArtwork || (c.proof && typeof c.proof === 'object' ? c.proof.cover_artwork : undefined) || c.fingerprint;
            const parent = findCardWithFallback(pool, c.card_id, c.rarity, isBombshell, coverArtwork);
            return {
              id: c.id || crypto.randomUUID(),
              cardId: parent.id,
              card: { ...parent, rarity: c.rarity, cardSet: cardSetOf(c, isBombshell) },
              cardSet: cardSetOf(c, isBombshell),
              coverArtwork: parent.coverArtwork,
              source: c.source || 'promo_code',
              claimedAt: c.claimed_at || new Date().toISOString(),
              edition: c.edition || 1,
              maxSupply: c.max_supply || 1000,
              isEcho: !!c.is_echo,
              echoGeneration: c.echo_generation,
              echoSourceDay: c.echo_source_day,
              proof: c.proof,
              ultraReward: c.ultra_reward,
              blockchainStatus: c.blockchain_status || 'offchain',
              fingerprint: c.fingerprint
            };
          });
          if (mappedCards.length > 0) {
            store.addToCollection(mappedCards);
          }
        }
      } catch (applyErr) {
        console.warn('Failed to immediately apply bonus code state to store:', applyErr);
      }

      return { 
        success: true, 
        rewardType: data.rewardType, 
        rewardValue: data.rewardValue,
        result: data.result
      };
    }
    return { success: false, error: 'Unknown validation failure' };
  } catch (e: any) {
    // Offline/guest fallback for Chunky promo code
    if (cleanCode === 'chunkybitch') {
      try {
        const parent = await getCardByDay(291);
        if (parent) {
          const pool = await fetchAllCards();
          const p = findCardWithFallback(pool, parent.id, 'uncommon');
          const realCard: OwnedCard = {
            id: crypto.randomUUID(),
            cardId: p.id,
            card: { ...p, rarity: 'uncommon', cardSet: 'gen-0' },
            cardSet: 'gen-0',
            source: 'promo_code',
            claimedAt: new Date().toISOString(),
            edition: 1,
            maxSupply: p.maxSupply || 100,
            isEcho: false,
            blockchainStatus: 'off-chain',
            coverArtwork: p.coverUrl,
          };
          const { useVaultStore } = await import('../store/useVaultStore');
          const store = useVaultStore.getState();
          if (store) {
            store.addToCollection([realCard]);
          }
          return {
            success: true,
            rewardType: 'card',
            rewardValue: 'card-291-uncommon',
            result: { card: { ...realCard, card_id: p.id, rarity: 'uncommon', claimed_at: realCard.claimedAt } }
          };
        }
      } catch (fallbackErr) {
        console.warn('Offline fallback for chunkybitch failed:', fallbackErr);
      }
    }
    return { success: false, error: e.message || 'Unknown network error' };
  }
}

/** Get player debug stats (RC1) */
export async function getDebugStats(): Promise<any> {
  try {
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'getDebugStats', payload: {} }
    });
    if (error || !data?.success) return null;
    return data.stats;
  } catch { return null; }
}

/** Request NFT mint */
export async function requestNftMint(cardOwnedId: string): Promise<{ success: boolean; txHash?: string; error?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('vault-engine', {
      body: { action: 'requestNftMint', payload: { cardOwnedId } }
    });
    if (error || !data?.success) return { success: false, error: data?.error || 'Unknown error' };
    return { success: true, txHash: data.txHash };
  } catch (e: any) { return { success: false, error: e.message }; }
}

// ===== DAILY PURCHASE LIMITS =====

export interface DailyLimits {
  day: number;
  standardCardsPulled: number;
  premiumCardsPulled: number;
}

export async function getClaimedCountForDay(day: number): Promise<number> {
  // Today's drop is a Gen 1 card once Gen 1 is live, so count that one.
  const dropId = day === getFeaturedDay() ? dailyCardId() : `card-${day}`;
  const gen1 = isGen1CardId(dropId);
  try {
    const { data } = await supabase
      .from('global_supply')
      .select('supply')
      .like('card_id_rarity', gen1 ? `${dropId}-%` : `${day}-%`);

    if (data && data.length > 0) {
      const total = data.reduce((sum: number, row: any) => sum + (row.supply || 0), 0);
      if (total > 0) return total;
    }

    // Resilient fallback: count directly from vault_collections
    const { count } = await supabase
      .from('vault_collections')
      .select('*', { count: 'exact', head: true })
      .or(gen1 ? `card_id.eq.${dropId}` : `card_id.eq.card-${day},card_id.eq.${day}`);

    if (count !== null && count > 0) return count;
  } catch (e) {
    console.error("Failed to fetch global supply", e);
  }
  return 0;
}

/** Fetch the claimed/minted count for a specific card + rarity tier. Gen 1 cards have their own count. */
export async function getClaimedCountForRarity(day: number, rarity: string, cardId?: string): Promise<number> {
  const gen1 = isGen1CardId(cardId);
  try {
    const { data } = await supabase
      .from('global_supply')
      .select('supply')
      .eq('card_id_rarity', gen1 ? `${cardId}-${rarity}` : `${day}-${rarity}`)
      .maybeSingle();
    if (data?.supply && data.supply > 0) return data.supply;

    // Resilient fallback: count directly from vault_collections
    const { count } = await supabase
      .from('vault_collections')
      .select('*', { count: 'exact', head: true })
      .or(gen1 ? `card_id.eq.${cardId}` : `card_id.eq.card-${day},card_id.eq.${day}`)
      .eq('rarity', rarity);
    return count || 0;
  } catch (e) {
    console.error('Failed to fetch rarity supply', e);
  }
  return 0;
}

export async function getPackRipCount(category: string): Promise<number> {
  try {
    const { count } = await supabase
      .from('vault_collections')
      .select('*', { count: 'exact', head: true })
      .eq('source', `pack_${category}`);
    return count || 0;
  } catch (e) {
    console.error("Failed to fetch pack rip count", e);
  }
  return 0;
}

export async function requestRunToken(
  songId: string
): Promise<{ token?: string; error?: string }> {
  // Mints a time-bound, single-use run token proving this client started a
  // run for this song. submit_score atomically consumes the token, which
  // defeats replay of captured tokens, not just captured requests. Tokens
  // expire after 30 minutes. Each submission needs its own token.
  try {
    const { data, error } = await supabase.rpc('request_run_token', {
      p_song_id: songId,
    });
    if (error) return { error: error.message };
    if (!data) return { error: 'No token issued' };
    return { token: data as string };
  } catch (err: any) {
    return { error: err?.message || 'Network error' };
  }
}

export async function submitGameplayRecord(payload: {
  songId: string;
  score: number;
  accuracy: number;
  maxCombo: number;
  medal: string;
  packRewarded?: boolean;
  rewardTier?: string;
  telemetry?: any;
  runToken?: string;
}): Promise<{ success: boolean; record?: any; error?: string }> {
  try {
    // Server-authoritative path: the submit_score RPC binds the row to
    // auth.uid(), requires a valid run token (anti-replay), rejects
    // unknown songs, enforces per-song score caps, medal/accuracy
    // plausibility, and reward-tier normalization. Direct writes to
    // gameplay_records are revoked, so this RPC is the only way a score
    // reaches the leaderboard.
    const { data: result, error } = await supabase.rpc('submit_score', {
      p_song_id: payload.songId,
      p_score: Math.round(payload.score),
      p_accuracy: payload.accuracy,
      p_max_combo: payload.maxCombo,
      p_medal: payload.medal,
      p_pack_rewarded: payload.packRewarded ?? false,
      p_reward_tier: payload.rewardTier ?? 'none',
      p_telemetry: payload.telemetry ?? null,
      p_run_token: payload.runToken ?? null,
    });

    if (error || !result?.success) {
      return { success: false, error: error?.message || (result as any)?.error || 'Failed to submit score' };
    }

    return { success: true, record: result.record };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

