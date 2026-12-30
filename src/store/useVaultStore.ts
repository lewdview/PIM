import { create } from 'zustand';
import { submitGameplayRecord, type VaultCard, type OwnedCard } from '../services/vaultService';
import { supabase } from '../services/supabaseClient';
import { getBombshellCoverUrl, getOwnBombshellCoverFile } from '../utils/bombshellCards';
import { cardSetOf, dailyCardId, isGen1Card, isGen1CardId } from '../lib/gen1';
import { getFeaturedDay } from '../utils/dayCalc';
import { clearPrimedGameCover } from '../utils/gameCover';
import { hydrateSettings, persistSettings } from '../utils/settingsStorage';


export interface ProfileSettings {
  audioOffset: number;
  laneKeys: [string, string, string];
  laneAltKeys?: [string, string, string];
  laneColors: [string, string, string];
  noteTheme: string;
  cardSkin: string;
  cardBack: string;
  gameBackground: string;
  gameTrack?: string;
  hudStyle?: 'beta' | 'console' | 'stanza' | 'neon';
  noteSkin?: 'match' | 'classic' | 'neon' | 'ink' | 'rail' | 'vinyl';
  lyricsMode?: 'off' | 'track' | 'poetic';
  /** Old on/off lyrics toggle, read once to seed lyricsMode. */
  trackLyrics?: boolean;
  backgroundBlur: number;
  hudMisses: boolean;
  comboDisplay: boolean;
  judgmentText: boolean;
  bgMusic: boolean;
  sfxEnabled: boolean;
  sfxVolume?: number;
  musicVolume?: number;
  haptics: boolean;
  missSystem: boolean;
  slideshowThreshold?: number;
  slideshowIsolate?: boolean;
  slideshowBrackets?: boolean;
  slideshowMode?: 'coco' | 'contour';
  povMode?: 'classic' | 'cyber_tunnel' | 'dynamic_stage';
  stagePovSwitch?: boolean;
  renderResolution?: 'native' | 'high' | 'medium' | 'low';
  gfxLevel?: 'ultra' | 'high' | 'medium' | 'low';
  fpsTarget?: 'auto' | '60' | '120' | '30';
  particleDensity?: 'full' | 'half' | 'minimal';
  bloomGlow?: boolean;
  autoQuality?: boolean;
  bgAnimation?: boolean;
  legacyGraphics?: boolean;
  packDesignStyle?: 'classic_foil' | 'cyber_cartridge';
  visualizerShape?: 'flower_of_life' | 'sri_yantra' | 'metatrons_cube' | 'bipolar_torus' | 'lakshmi_star';
  visualizerTheme?: 'cyan_pink' | 'emerald_orange' | 'gold_purple' | 'rainbow';
  visualizerPlaylistMode?: 'all_catalog' | 'unlocked_only';
  visualizerRepeatMode?: 'all' | 'one' | 'shuffle' | 'off';
  chartVariant?: 'v6_master' | 'v5_flagship' | 'v4_neural' | 'v3_master' | 'v1_gimmicks' | 'v2_minimal' | 'canonical';
}

export interface ProfileProgression {
  tutorialCompleted: boolean;
  seenWelcomeModal: boolean;
  noteGenerationSource: 'auto' | 'lyrics' | 'bpm';
  rewardTiers?: Record<string, string>;
}

export interface ProfileCheats {
  noclip: boolean;
  iddqd: boolean;
  povChanger?: boolean;
  stunnerSection?: boolean;
  freeStella?: boolean;
  purchasedStunners?: string[];
  chartEditions?: boolean;
}

export interface RevealPackMeta {
  category: string;
  size?: string;
  label: string;
  icon: string;
  accent: string;
  gradient: string;
  price: string;
  cardCount: number;
  revealType: 'tap' | 'slide' | 'cinematic';
  coverImage?: string;
  redirectPath?: string;
  showRipAnother?: boolean;
  /** Set when the pack was bought with sparks: what another one costs. */
  sparkCost?: number;
  /** Dev fixture pack (src/dev/devPackReveal.ts): never persist rewards for its mock cards. */
  fixture?: boolean;
}

interface VaultState {
  // Daily card
  dailyCard: VaultCard | null;
  hasClaimed: boolean;

  // Collection
  collection: OwnedCard[];

  // Prestige Score (formerly Echo Prestige Score)
  prestigeScore: number;
  echoPrestigeScore: number; // Backward-compatible alias

  // Pack reveal
  revealCards: OwnedCard[];
  isRevealing: boolean;
  revealPackMeta: RevealPackMeta | null;

  // Loading
  isLoading: boolean;
  hasLoadedData: boolean;
  /** The last load didn't finish. What's on screen may be out of date; nothing is lost. */
  loadFailed: boolean;
  // The user id the cached vault data belongs to. Guards against serving
  // stale guest-session data after the user signs into a real identity
  // (previously required a manual refresh to pick up the new profile).
  loadedUserId: string | null;

  // Token system
  tokenBalance: number;

  // Ecosystem state
  supplyMap: Record<string, number>;


  // Daily limits (from Supabase profile)
  dailyLimits: { standard: number; premium: number };
  hasOnboarded: boolean | null;

  // Stats
  streakCount: number;
  totalPulls: number;
  pullsSinceRarePlus: number;
  totalBurns: number;

  // Admin Config State
  adminConfig: any;

  // Modifiers
  equippedCardId: string | null;
  unlockedSkins: string[];
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;

  // User Progress Database Sync State
  highScores: Record<string, number>;
  medals: Record<string, string>;
  fragments: Record<string, number>;
  milestoneClaims: Record<string, boolean>;
  campaignClears: Record<string, { medal: string; score: number }>;
  claimedRewards: Record<string, string[]>;

  packDesignStyle: 'classic_foil' | 'cyber_cartridge';
  setPackDesignStyle: (style: 'classic_foil' | 'cyber_cartridge') => void;

  settings: ProfileSettings;
  progression: ProfileProgression;
  unlockedCheats: ProfileCheats;

  // Actions
  setDailyCard: (card: VaultCard | null) => void;
  setHasClaimed: (claimed: boolean) => void;
  silentClaimDailyDrop: (day: number) => Promise<OwnedCard | null>;
  grantCardShards: (card: OwnedCard | null | undefined) => Promise<void>;
  setCollection: (cards: OwnedCard[]) => void;
  addToCollection: (cards: OwnedCard[]) => void;
  removeFromCollection: (ownedId: string) => void;
  startReveal: (cards: OwnedCard[], meta?: RevealPackMeta) => void;
  endReveal: () => void;
  setLoading: (loading: boolean) => void;
  setTokenBalance: (balance: number) => void;
  addTokens: (amount: number) => Promise<void>;
  /** Re-reads the server balance (the server is the only writer of profiles.tokens). */
  refreshTokenBalance: () => Promise<void>;
  /** One-time welcome bonus; granted server-side for signed-in (incl. guest) sessions. */
  claimOnboardingBonus: () => Promise<void>;
  setEquippedCardId: (id: string | null) => void;
  setPreferredCardCover: (day: number, coverArtwork: string) => void;
  loadVaultData: (force?: boolean) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  unlockSkin: (skinId: string, cost: number) => Promise<boolean>;
  optionsModalOpen: boolean;
  setOptionsModalOpen: (open: boolean) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  updateSettings: (settings: Partial<ProfileSettings>) => Promise<void>;
  updateProgression: (progression: Partial<ProfileProgression>) => Promise<void>;
  updateCheats: (cheats: Partial<ProfileCheats>) => Promise<void>;
  incrementBurns: (count?: number, isEcho?: boolean) => void;
  setAdminConfig: (config: any) => void;

  // Profile Identity Actions
  updateProfile: (displayName: string, avatarUrl?: string | null, username?: string | null) => Promise<void>;

  // Database Sync Actions
  syncHighScore: (songId: string, score: number, accuracy: number, maxCombo: number, medal: string, telemetry?: any, runToken?: string) => Promise<void>;
  syncMedal: (songId: string, medal: string) => Promise<void>;
  syncFragments: (songId: string, count: number) => Promise<void>;
  syncMilestoneClaim: (monthNum: number, milestoneNum: number) => Promise<void>;
  syncCampaignClear: (songId: string, medal: string, score: number) => Promise<void>;
  syncClaimedRewards: (songId: string, tiers: string[]) => void;
  resetToBlankSlate: () => void;
}

export function calculatePrestigeScore(
  collection: OwnedCard[],
  streakCount: number,
  totalPulls: number,
  totalBurns: number = 0
): number {
  let score = 0;
  score += (streakCount || 0) * 120;
  score += (totalPulls || 0) * 15;
  score += (totalBurns || 0) * 150; // Every burned card permanently awards +150 Vault Prestige

  for (const c of collection) {
    if (!c || !c.card) continue;
    const rarity = c.card.rarity;
    if (rarity === 'common') score += 10;
    else if (rarity === 'uncommon') score += 25;
    else if (rarity === 'rare') score += 60;
    else if (rarity === 'legendary') score += 350;
    else if (rarity === 'mythic') score += 800;

    if (c.edition === 1) score += 500;
    if (c.proof && (c.proof as any) !== 'none') score += 200;
    if (c.isEcho) score += 400; // Owned Echo Cards in rotation yield +400 bonus prestige
  }
  return score;
}

// Backward-compatible alias
export const calculateEchoPrestigeScore = calculatePrestigeScore;

// ── Centralized card-ownership helpers ──────────────────────────────────────
// Single source of truth for "does this collection contain a card for day N".
// Card identity has drifted across three key schemes (card.day, `day_N`,
// `card-N`, `day-N` incl. zero-padded variants) — match all of them here so
// call sites never hand-roll their own variant again.

const RARITY_RANK: Record<string, number> = {
  common: 0,
  uncommon: 1,
  rare: 2,
  legendary: 3,
  mythic: 4,
};

export function cardMatchesDay(
  c: OwnedCard | null | undefined,
  day: number
): boolean {
  if (!c || !Number.isFinite(day)) return false;
  if (c.card && c.card.day === day) return true;
  for (const v of [c.cardId, c.id]) {
    if (!v || typeof v !== 'string') continue;
    if (v === `day_${day}` || v === `card-${day}` || v === `day-${day}`) return true;
    const m = v.match(/^(?:day[_-]|card-|genone-)0*(\d+)$/);
    if (m && parseInt(m[1], 10) === day) return true;
  }
  return false;
}

/** True when the collection holds at least one card for the given 365 day. */
export function ownsCardForDay(
  collection: OwnedCard[] | null | undefined,
  day: number
): boolean {
  return Array.isArray(collection) && collection.some((c) => cardMatchesDay(c, day));
}

/**
 * True when there is no free card left to claim for this day. Once Gen 1 is live, today's free
 * card is a Gen 1 card, and owning the song's Gen 0 card doesn't count as having it.
 */
export function ownsDropForDay(
  collection: OwnedCard[] | null | undefined,
  day: number
): boolean {
  if (day !== getFeaturedDay() || !isGen1CardId(dailyCardId())) return ownsCardForDay(collection, day);
  return Array.isArray(collection) && collection.some((c) => isGen1Card(c) && cardMatchesDay(c, day));
}

/** Highest-rarity owned card for the day (for variant artwork / modifiers). */
export function getHighestOwnedCard(
  collection: OwnedCard[] | null | undefined,
  day: number
): OwnedCard | null {
  if (!Array.isArray(collection)) return null;
  let best: OwnedCard | null = null;
  let bestRank = -1;
  for (const c of collection) {
    if (!cardMatchesDay(c, day)) continue;
    const rank = RARITY_RANK[String(c?.card?.rarity || 'common').toLowerCase()] ?? 0;
    if (rank > bestRank) {
      best = c;
      bestRank = rank;
    }
  }
  return best;
}

// ── Award Play shard helpers ────────────────────────────────────────────────
// Shards are earned per song from pack pulls (common 2 / uncommon 3 / rare 5 /
// legendary+mythic 10) and recorded in the fragments map. 10 shards unlocks
// Award Play for that song: high scores earn prize packs.

export const AWARD_PLAY_SHARD_THRESHOLD = 10;

/** Shard gain per card rarity — single source of truth for the shard economy. */
export const SHARD_GAIN_BY_RARITY: Record<string, number> = {
  common: 2,
  uncommon: 3,
  rare: 5,
  legendary: 10,
  mythic: 10,
};

/** Shards earned when a card of the given rarity is granted (pack pull or silent claim). */
export function shardGainForRarity(rarity: string | undefined | null): number {
  return SHARD_GAIN_BY_RARITY[String(rarity || 'common').toLowerCase()] ?? 2;
}

/** Read one fragments bucket, treating missing/non-numeric as 0. */
function shardBucket(
  fragments: Record<string, number> | null | undefined,
  key: string
): number {
  if (!fragments) return 0;
  const v = fragments[key];
  return typeof v === 'number' && v > 0 ? v : 0;
}

/**
 * Gen-0 shard count for a 365 day: the `card-{day}` bucket, with the legacy
 * `day-*` key spellings as aliases of that same gen-0 count.
 */
export function getGen0ShardsForDay(
  fragments: Record<string, number> | null | undefined,
  day: number
): number {
  if (!fragments || !Number.isFinite(day)) return 0;
  return Math.max(
    shardBucket(fragments, `card-${day}`),
    shardBucket(fragments, `day-${String(day).padStart(3, '0')}`),
    shardBucket(fragments, `day-${day}`)
  );
}

/**
 * Bombshell shard count for a 365 day: the `bombshell-{day}` bucket.
 * Bombshell shards are their own count, like bombshell supply — they
 * never add into the gen-0 numbers.
 */
export function getBombshellShardsForDay(
  fragments: Record<string, number> | null | undefined,
  day: number
): number {
  if (!fragments || !Number.isFinite(day)) return 0;
  return shardBucket(fragments, `bombshell-${day}`);
}

/** Gen 1 shard count for a 365 day: the `genone-{day}` bucket. Its own count, like Bombshells. */
export function getGen1ShardsForDay(
  fragments: Record<string, number> | null | undefined,
  day: number
): number {
  if (!fragments || !Number.isFinite(day)) return 0;
  return shardBucket(fragments, `genone-${day}`);
}

/**
 * Award Play shard count for a 365 day: the highest of the day's three separate
 * counts (gen-0, bombshell and gen-1). The buckets are never summed — either
 * set's count reaching the threshold on its own unlocks Award Play.
 */
export function getShardsForDay(
  fragments: Record<string, number> | null | undefined,
  day: number
): number {
  return Math.max(
    getGen0ShardsForDay(fragments, day),
    getBombshellShardsForDay(fragments, day),
    getGen1ShardsForDay(fragments, day)
  );
}

/** True when the song has enough shards to unlock Award Play prizes. */
export function isAwardPlayUnlocked(
  fragments: Record<string, number> | null | undefined,
  day: number
): boolean {
  return getShardsForDay(fragments, day) >= AWARD_PLAY_SHARD_THRESHOLD;
}

// Loading a big vault can top up hundreds of songs. Sent all at once, they use up the browser's connections and
// other files fail to load, and two saves for one song can both insert. So three go out at a time.
const fragmentQueue: (() => Promise<void>)[] = [];
let fragmentWorkers = 0;
function syncUserFragmentToDb(userId: string, songId: string, count: number): Promise<void> {
  return new Promise((resolve) => {
    fragmentQueue.push(() => saveUserFragment(userId, songId, count).finally(resolve));
    if (fragmentWorkers >= 3) return;
    fragmentWorkers++;
    void (async () => {
      for (let job = fragmentQueue.shift(); job; job = fragmentQueue.shift()) await job();
      fragmentWorkers--;
    })();
  });
}

async function saveUserFragment(userId: string, songId: string, count: number) {
  if (!userId || !songId) return;
  try {
    // 1. Query for existing fragment record using the actual database columns (fragment_id, amount)
    const { data: existing, error: selectErr } = await supabase
      .from('user_fragments')
      .select('id, amount')
      .eq('user_id', userId)
      .eq('fragment_id', songId)
      .order('amount', { ascending: false })
      .limit(1) // Some songs were saved twice in the past; the highest count is the real one.
      .maybeSingle();

    if (selectErr) {
      // If table or column doesn't exist, exit quietly
      return;
    }

    if (existing?.id) {
      // Update existing record
      await supabase
        .from('user_fragments')
        .update({ amount: count, acquired_at: new Date().toISOString() })
        .eq('id', existing.id);
    } else {
      // Insert new record
      await supabase
        .from('user_fragments')
        .insert({
          user_id: userId,
          fragment_id: songId,
          amount: count,
          acquired_at: new Date().toISOString()
        });
    }
  } catch (err) {
    console.warn('[VaultSync] Fragment DB sync failed (non-fatal):', err);
  }
}

async function syncCampaignClearToDb(userId: string, songId: string, medal: string, score: number) {
  if (!userId || !songId) return;
  try {
    // Server merges monotonically (best medal, highest score).
    const { error } = await supabase.rpc('record_campaign_clear', {
      p_song_id: songId,
      p_medal: medal || 'NONE',
      p_score: Math.max(0, Math.round(score || 0)),
    });
    if (error) console.warn('[VaultSync] Campaign clear DB sync failed (non-fatal):', error.message);
  } catch (err) {
    console.warn('[VaultSync] Campaign clear DB sync failed (non-fatal):', err);
  }
}

async function syncMilestoneClaimToDb(userId: string, monthNum: number, milestoneNum: number) {
  if (!userId) return;
  try {
    const payload = {
      user_id: userId,
      chapter: String(monthNum),
      milestone_index: milestoneNum,
      month_num: monthNum,
      milestone_num: milestoneNum,
      claimed_at: new Date().toISOString()
    };

    // Primary: Insert with all columns (synchronized across schema versions)
    const { error } = await supabase.from('campaign_milestone_claims').insert(payload);
    if (!error || error.code === '23505') {
      // 23505 is PostgreSQL unique_violation: already recorded in database
      return;
    }

    // Fallback for older database schemas that lack dual columns:
    if (error.message?.includes('column') || error.code === 'PGRST204' || error.code === '42703') {
      const { error: errChapter } = await supabase.from('campaign_milestone_claims').insert({
        user_id: userId,
        chapter: String(monthNum),
        milestone_index: milestoneNum,
        claimed_at: new Date().toISOString()
      });

      if (errChapter && (errChapter.message?.includes('column') || errChapter.code === 'PGRST204' || errChapter.code === '42703')) {
        await supabase.from('campaign_milestone_claims').insert({
          user_id: userId,
          month_num: monthNum,
          milestone_num: milestoneNum,
          claimed_at: new Date().toISOString()
        });
      }
    }
  } catch (err) {
    console.warn('[VaultSync] Milestone claim DB sync failed (non-fatal):', err);
  }
}

interface VaultLoad { userId: string; done: Promise<void>; again?: Promise<void> }
/** The load in progress, if any. */
let vaultLoad: VaultLoad | null = null;

export const useVaultStore = create<VaultState>((set, get) => ({
  dailyCard: null,
  hasClaimed: false,
  collection: [],
  prestigeScore: 0,
  echoPrestigeScore: 0,
  revealCards: [],
  isRevealing: false,
  revealPackMeta: null,
  isLoading: false,
  hasLoadedData: false,
  loadFailed: false,
  loadedUserId: null,
  tokenBalance: 0,
  supplyMap: {},
  dailyLimits: { standard: 0, premium: 0 },
  hasOnboarded: null,
  streakCount: 0,
  totalPulls: 0,
  pullsSinceRarePlus: 0,
  totalBurns: parseInt(localStorage.getItem('th3vault_total_burns') || '0', 10) || 0,
  adminConfig: null,
  equippedCardId: null,
  unlockedSkins: JSON.parse(localStorage.getItem('local_unlocked_skins') || '["original", "glitch", "glass"]'),
  displayName: null,
  username: null,
  avatarUrl: null,
  optionsModalOpen: false,
  commandPaletteOpen: false,
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  toggleCommandPalette: () => set((state) => ({ commandPaletteOpen: !state.commandPaletteOpen })),

  packDesignStyle: ((localStorage.getItem('pim_pack_design_style') as any) || 'classic_foil'),
  setPackDesignStyle: (style) => {
    localStorage.setItem('pim_pack_design_style', style);
    localStorage.setItem('opt_packDesignStyle', style);
    set((state) => ({ 
      packDesignStyle: style,
      settings: { ...state.settings, packDesignStyle: style }
    }));
  },

  setAdminConfig: (config) => set({ adminConfig: config }),

  incrementBurns: (count = 1, isEcho = false) => set((state) => {
    const nextBurns = (state.totalBurns || 0) + count;
    localStorage.setItem('th3vault_total_burns', String(nextBurns));
    const nextScore = calculatePrestigeScore(state.collection, state.streakCount, state.totalPulls, nextBurns);
    return {
      totalBurns: nextBurns,
      prestigeScore: nextScore,
      echoPrestigeScore: nextScore,
    };
  }),

  settings: hydrateSettings(),
  progression: {
    tutorialCompleted: localStorage.getItem("pim_tutorial_completed") === "true",
    seenWelcomeModal: localStorage.getItem("opt_seen_welcome_modal") === "true" || localStorage.getItem("rc2_seen_key") === "1",
    noteGenerationSource: (localStorage.getItem("opt_noteGenerationSource") as any) || "auto",
    rewardTiers: {},
  },
  unlockedCheats: {
    noclip: localStorage.getItem("opt_unlocked_noclip") === "true",
    iddqd: localStorage.getItem("opt_unlocked_iddqd") === "true",
    povChanger: localStorage.getItem("opt_unlocked_pov") === "true",
    stunnerSection: localStorage.getItem("opt_unlocked_stunner_section") === "true",
    freeStella: localStorage.getItem("opt_free_stella_unlocked") === "true",
    chartEditions: localStorage.getItem("opt_unlocked_chart_editions") === "true",
    purchasedStunners: (() => {
      try {
        return JSON.parse(localStorage.getItem("opt_purchased_stunners") || "[]");
      } catch {
        return [];
      }
    })(),
  },

  // Initial Sync State
  highScores: {},
  medals: {},
  fragments: {},
  milestoneClaims: {},
  campaignClears: {},
  claimedRewards: {},

  setDailyCard: (card) => set({ dailyCard: card }),
  setHasClaimed: (claimed) => set({ hasClaimed: claimed }),
  // Grant shards for a newly-granted card (silent claims, etc.) — same economy
  // as pack pulls. Without this, a silently-claimed card leaves its song short
  // of the 10-shard Award Play unlock and prizes silently never fire.
  grantCardShards: async (card: OwnedCard | null | undefined) => {
    const key = card?.card?.id;
    if (!card || !key) return;
    const gain = shardGainForRarity((card.card as { rarity?: string }).rarity);
    const oldTotal = get().fragments[key] ?? 0;
    const newTotal = Math.min(10, oldTotal + gain);
    if (newTotal > oldTotal) {
      await get().syncFragments(key, newTotal);
    }
  },

  silentClaimDailyDrop: async (day: number) => {
    const currentState = get();

    // 1. Strict check: If user already owns the card for this day in collection, do not re-claim
    const alreadyOwnsCard = ownsDropForDay(currentState.collection, day);

    if (alreadyOwnsCard) {
      console.log(`[Silent Claim] User already owns card for Day ${day}. Skipping duplicate claim.`);
      return null;
    }

    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user?.id;

    if (userId) {
      // Authenticated user with wallet/account:
      // If already claimed today's daily drop, skip minting duplicate
      if (currentState.hasClaimed) {
        console.log(`[Silent Claim] Authenticated user already claimed today's drop. Skipping duplicate claim.`);
        return null;
      }

      const { claimDailyCard } = await import('../services/vaultService');
      const card = await claimDailyCard(day);
      if (card) {
        set((state) => {
          const filtered = state.collection.filter(c => c && c.id !== card.id);
          const nextCollection = [...filtered, card];
          const newScore = calculatePrestigeScore(nextCollection, state.streakCount, state.totalPulls, state.totalBurns);
          return {
            collection: nextCollection,
            hasClaimed: true,
            prestigeScore: newScore,
            echoPrestigeScore: newScore,
          };
        });
        // Silent grants must carry shards too — otherwise the song sits under
        // the 10-shard Award Play unlock and prizes never fire.
        await get().grantCardShards(card);
      }
      return card;
    } else {
      // Unauthenticated / Guest user:
      const { silentClaimGuestDailyCard, guestClaimKey } = await import('../services/vaultService');
      const claimKey = guestClaimKey(day);
      if (localStorage.getItem(claimKey) === 'true') {
        console.log(`[Silent Claim] Guest already claimed Day ${day} drop. Skipping duplicate claim.`);
        return null;
      }

      const card = await silentClaimGuestDailyCard(day);
      if (card) {
        set((state) => {
          const exists = state.collection.some(c => c && c.id === card.id);
          const nextCollection = exists ? state.collection : [...state.collection, card];
          const newScore = calculatePrestigeScore(nextCollection, state.streakCount, state.totalPulls, state.totalBurns);
          return {
            collection: nextCollection,
            hasClaimed: true,
            prestigeScore: newScore,
            echoPrestigeScore: newScore,
          };
        });
        await get().grantCardShards(card);
      }
      return card;
    }
  },
  setCollection: (cards) => set((state) => {
    const valid = cards.filter(c => c && c.card);
    const newScore = calculatePrestigeScore(valid, state.streakCount, state.totalPulls, state.totalBurns);
    return { 
      collection: valid,
      prestigeScore: newScore,
      echoPrestigeScore: newScore,
    };
  }),
  addToCollection: (cards) => set((state) => {
    const valid = cards.filter(c => c && c.card);
    const existingIds = new Set(state.collection.map(c => c.id));
    const uniqueNewCards = valid.filter(c => !existingIds.has(c.id));
    const nextCollection = [...state.collection, ...uniqueNewCards];
    const newScore = calculatePrestigeScore(nextCollection, state.streakCount, state.totalPulls, state.totalBurns);
    return {
      collection: nextCollection,
      prestigeScore: newScore,
      echoPrestigeScore: newScore,
    };
  }),
  removeFromCollection: (ownedId) => set((state) => {
    const nextCollection = state.collection.filter(c => c && c.id !== ownedId && c.card);
    const newScore = calculatePrestigeScore(nextCollection, state.streakCount, state.totalPulls, state.totalBurns);
    return {
      collection: nextCollection,
      prestigeScore: newScore,
      echoPrestigeScore: newScore,
    };
  }),
  startReveal: (cards, meta) => set({ revealCards: cards, isRevealing: true, revealPackMeta: meta ?? null }),
  endReveal: () => set({ isRevealing: false, revealPackMeta: null }),
  setLoading: (loading) => set({ isLoading: loading }),
  setTokenBalance: (balance) => set({ tokenBalance: balance }),
  setEquippedCardId: (id) => set({ equippedCardId: id }),
  setPreferredCardCover: (day, coverArtwork) => {
    try {
      localStorage.setItem(`preferred_bombshell_cover_${day}`, coverArtwork);
      clearPrimedGameCover(day);
      window.dispatchEvent(new CustomEvent('bombshell_cover_changed', { detail: { day, coverArtwork } }));
    } catch {}

    set((state) => {
      const nextCollection = state.collection.map((c) => {
        if (c && c.card && c.card.day === day && (c.cardSet === 'bombshell' || c.card.cardSet === 'bombshell')) {
          // Only the displayed art follows the preference. coverArtwork stays the
          // cover this copy was pulled with: it is what unlocks that cover, so
          // overwriting it made every other owned cover vanish from the picker.
          const ownArt = getOwnBombshellCoverFile(c) || undefined;
          return {
            ...c,
            coverArtwork: ownArt,
            card: {
              ...c.card,
              coverArtwork: ownArt,
              coverUrl: getBombshellCoverUrl(day, coverArtwork),
            },
          };
        }
        return c;
      });
      return { collection: nextCollection };
    });
  },
  setOptionsModalOpen: (open) => set({ optionsModalOpen: open }),
  loadVaultData: async (force = false) => {
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    if (!userId) {
      set({ hasLoadedData: false, loadedUserId: null });
      return;
    }
    if (get().hasLoadedData && !force && get().loadedUserId === userId) return;

    // Several screens ask at once on arrival. They share one load. A forced refresh waits for it, then
    // reads again, because it's asked for right after something changed.
    if (vaultLoad?.userId === userId) {
      if (!force) return vaultLoad.done;
      vaultLoad.again ??= vaultLoad.done.then(() => get().loadVaultData(true));
      return vaultLoad.again;
    }
    let finish = () => {};
    const thisLoad: VaultLoad = { userId, done: new Promise<void>((resolve) => { finish = resolve; }) };
    vaultLoad = thisLoad;

    // Another player's cards never stand in for this one's.
    if (get().loadedUserId && get().loadedUserId !== userId) set({ collection: [], hasLoadedData: false, loadedUserId: null });
    set({ isLoading: true });
    let loaded = false;
    const stillSignedIn = async () => (await supabase.auth.getSession()).data.session?.user.id === userId;
    try {
      const { getDayIndex } = await import('../utils/dayCalc');
      const { initAdminConfig } = await import('../utils/adminConfig');
      
      const today = getDayIndex();
      
      // Initialize global admin configuration settings from the database
      await initAdminConfig();

      let profileRes: any;
      try {
        profileRes = await supabase.from('profiles').select('tokens, daily_standard_purchased, daily_premium_purchased, last_purchase_day, has_onboarded, streak_count, total_pulls, pulls_since_rare_plus, total_burns, unlocked_skins, display_name, username, avatar_url, settings, progression, unlocked_cheats').eq('id', userId).single();
        if (profileRes.error && profileRes.error.message.includes('column')) {
          throw new Error('Fallback');
        }
      } catch {
        console.warn("[Sync] New profile columns not found, falling back to legacy profile columns");
        profileRes = await supabase.from('profiles').select('tokens, daily_standard_purchased, daily_premium_purchased, last_purchase_day, has_onboarded, streak_count, total_pulls, pulls_since_rare_plus, total_burns, unlocked_skins, display_name, username, avatar_url').eq('id', userId).single();
      }

      // No row yet is normal for a brand-new guest. Anything else is a failed read, not an empty account.
      if (profileRes.error && profileRes.error.code !== 'PGRST116') throw new Error(`Profile didn't load: ${profileRes.error.message}`);

      // The whole collection, 1,000 rows at a time. The order keeps a card from being skipped or repeated between pages.
      // A failed page is retried, then thrown: a partial collection must never look like a complete one.
      const fetchAllVaultCards = async (uid: string) => {
        const allCards: any[] = [];
        const pageSize = 1000;
        for (let from = 0; ; from += pageSize) {
          let page: any[] | null = null;
          for (let attempt = 0; !page; attempt++) {
            const { data, error } = await supabase
              .from('vault_collections')
              .select('*')
              .eq('owner_id', uid)
              .order('claimed_at', { ascending: true })
              .order('id', { ascending: true })
              .range(from, from + pageSize - 1);
            if (!error && data) page = data;
            else if (attempt >= 2) throw new Error(`Cards didn't load: ${error?.message ?? 'no data'}`);
            else await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
          }
          allCards.push(...page);
          if (page.length < pageSize) return allCards;
        }
      };

      const [
        vault, 
        supplyRes,
        gameplayRes,
        fragmentsRes,
        milestonesRes,
        campaignClearsRes,
        payoutsRes
      ] = await Promise.all([
        fetchAllVaultCards(userId),
        supabase.from('global_supply').select('*').range(0, 9999),
        supabase.from('gameplay_records').select('*').eq('user_id', userId).range(0, 9999),
        supabase.from('user_fragments').select('*').eq('user_id', userId).range(0, 9999),
        supabase.from('campaign_milestone_claims').select('*').eq('user_id', userId).range(0, 9999),
        supabase.from('campaign_clears').select('song_id, medal, score').eq('user_id', userId).range(0, 9999),
        supabase.from('gameplay_reward_payouts').select('song_id, tier').eq('user_id', userId).range(0, 9999),
      ]);
      
      if (!(await stillSignedIn())) return;
      const profile = profileRes.data;
      const supplyData = supplyRes.data;

      let currentStreak = 0;
      let currentPulls = 0;
      let mappedCards: OwnedCard[] = [];

      if (profile) {
        currentStreak = profile.streak_count || 0;
        currentPulls = profile.total_pulls || 0;

        // Merge Settings
        const localSettings = get().settings;
        const dbSettings = (profile as any).settings || {};
        const mergedSettings = { ...localSettings, ...dbSettings };

        // Merge Progression
        const localProgression = get().progression;
        const dbProgression = (profile as any).progression || {};
        const isTutorialLocallyDone = localStorage.getItem('pim_tutorial_completed') === 'true';
        const isWelcomeLocallyDone = localStorage.getItem('rc2_seen_key') === '1';

        const dbTutDone = dbProgression.tutorialCompleted;
        // Tutorial completion is monotonic: once completed on any device or
        // session, a stale server record must never revoke it. Without this,
        // signing in with GitHub after completing as guest clobbers the local
        // completion and bounces the user back into the tutorial. The
        // sync-back below heals the server copy.
        const finalTutDone =
          Boolean(dbTutDone) ||
          Boolean(localProgression.tutorialCompleted && isTutorialLocallyDone);

        const mergedProgression = {
          ...localProgression,
          ...dbProgression,
          tutorialCompleted: finalTutDone,
          seenWelcomeModal: Boolean(localProgression.seenWelcomeModal || dbProgression.seenWelcomeModal || isWelcomeLocallyDone),
        };

        // Merge Cheats
        const localCheats = get().unlockedCheats;
        const dbCheats = (profile as any).unlocked_cheats || {};
        const mergedCheats = { ...localCheats, ...dbCheats };

        // Check if database needs an initial push from local cache
        const hasDbSettings = (profile as any).settings && Object.keys((profile as any).settings).length > 0;
        const hasDbProgression = (profile as any).progression && Object.keys((profile as any).progression).length > 0;
        const hasDbCheats = (profile as any).unlocked_cheats && Object.keys((profile as any).unlocked_cheats).length > 0;

        const needsSettingsSync = !hasDbSettings && Object.keys(localSettings).length > 0;
        const needsProgressionSync = (!hasDbProgression && Object.keys(localProgression).length > 0) || (mergedProgression.tutorialCompleted && !dbProgression.tutorialCompleted);
        const needsCheatsSync = !hasDbCheats && Object.keys(localCheats).length > 0;

        if ((needsSettingsSync || needsProgressionSync || needsCheatsSync) && !profileRes.error) {
          const updates: any = {};
          if (needsSettingsSync) updates.settings = mergedSettings;
          if (needsProgressionSync) updates.progression = mergedProgression;
          if (needsCheatsSync) updates.unlocked_cheats = mergedCheats;

          supabase.from('profiles').update(updates).eq('id', userId).then(({ error }) => {
            if (error) console.error("[Sync] Error backing up local settings/progression to DB:", error.message);
          });
        }

        // Cache back to localStorage
        localStorage.setItem("opt_audioOffset", String(mergedSettings.audioOffset));
        localStorage.setItem("opt_laneKey_0", mergedSettings.laneKeys[0]);
        localStorage.setItem("opt_laneKey_1", mergedSettings.laneKeys[1]);
        localStorage.setItem("opt_laneKey_2", mergedSettings.laneKeys[2]);
        if (mergedSettings.laneAltKeys) {
          mergedSettings.laneAltKeys.forEach((k, i) => localStorage.setItem(`opt_laneAltKey_${i}`, k));
        }
        localStorage.setItem("opt_laneColor_0", mergedSettings.laneColors[0]);
        localStorage.setItem("opt_laneColor_1", mergedSettings.laneColors[1]);
        localStorage.setItem("opt_laneColor_2", mergedSettings.laneColors[2]);
        localStorage.setItem("opt_noteTheme", mergedSettings.noteTheme);
        localStorage.setItem("opt_cardSkin", mergedSettings.cardSkin);
        localStorage.setItem("opt_cardBack", mergedSettings.cardBack);
        localStorage.setItem("opt_gameBackground", mergedSettings.gameBackground);
        if (mergedSettings.gameTrack) localStorage.setItem("opt_gameTrack", mergedSettings.gameTrack);
        localStorage.setItem("opt_backgroundBlur", String(mergedSettings.backgroundBlur));
        localStorage.setItem("opt_hudMisses", String(mergedSettings.hudMisses));
        localStorage.setItem("opt_comboDisplay", String(mergedSettings.comboDisplay));
        localStorage.setItem("opt_judgmentText", String(mergedSettings.judgmentText));
        localStorage.setItem("opt_bgMusic", String(mergedSettings.bgMusic));
        localStorage.setItem("opt_sfxEnabled", String(mergedSettings.sfxEnabled ?? true));
        localStorage.setItem("opt_haptics", String(mergedSettings.haptics));
        localStorage.setItem("opt_missSystem", String(mergedSettings.missSystem));
        if (mergedSettings.renderResolution) localStorage.setItem("opt_renderResolution", mergedSettings.renderResolution);
        if (mergedSettings.gfxLevel) localStorage.setItem("opt_gfxLevel", mergedSettings.gfxLevel);
        if (mergedSettings.fpsTarget) localStorage.setItem("opt_fpsTarget", mergedSettings.fpsTarget);
        if (mergedSettings.particleDensity) localStorage.setItem("opt_particleDensity", mergedSettings.particleDensity);
        if (mergedSettings.bloomGlow !== undefined) localStorage.setItem("opt_bloomGlow", String(mergedSettings.bloomGlow));
        if (mergedSettings.autoQuality !== undefined) localStorage.setItem("opt_autoQuality", String(mergedSettings.autoQuality));
        if (mergedSettings.bgAnimation !== undefined) localStorage.setItem("opt_bgAnimation", String(mergedSettings.bgAnimation));
        if (mergedSettings.legacyGraphics !== undefined) localStorage.setItem("opt_legacyGraphics", String(mergedSettings.legacyGraphics));
        if (mergedSettings.chartVariant) localStorage.setItem("opt_chartVariant", mergedSettings.chartVariant);

        localStorage.setItem("pim_tutorial_completed", String(mergedProgression.tutorialCompleted));
        localStorage.setItem("rc2_seen_key", mergedProgression.seenWelcomeModal ? "1" : "0");
        localStorage.setItem("opt_noteGenerationSource", mergedProgression.noteGenerationSource);

        localStorage.setItem("opt_unlocked_noclip", String(mergedCheats.noclip));
        localStorage.setItem("opt_unlocked_iddqd", String(mergedCheats.iddqd));
        localStorage.setItem("opt_unlocked_pov", String(mergedCheats.povChanger ?? false));
        localStorage.setItem("opt_unlocked_chart_editions", String(mergedCheats.chartEditions ?? false));

        const dbTokens = typeof profile.tokens === 'number' ? profile.tokens : 0;
        const effectiveTokens = dbTokens;
        try {
          localStorage.setItem('pim_token_balance', String(effectiveTokens));
        } catch {}

        set({ 
          tokenBalance: effectiveTokens,
          hasOnboarded: profile.has_onboarded ?? false,
          streakCount: currentStreak,
          totalPulls: currentPulls,
          pullsSinceRarePlus: profile.pulls_since_rare_plus || 0,
          unlockedSkins: profile.unlocked_skins || [],
          displayName: profile.display_name || null,
          username: profile.username || null,
          avatarUrl: profile.avatar_url || null,
          settings: mergedSettings,
          progression: mergedProgression,
          unlockedCheats: mergedCheats,
        });
        if (profile.last_purchase_day === today) {
          set({ dailyLimits: { standard: profile.daily_standard_purchased || 0, premium: profile.daily_premium_purchased || 0 } });
        } else {
          set({ dailyLimits: { standard: 0, premium: 0 } });
        }
      }

      if (!profile) {
        // No profile row yet (e.g. the anonymous bootstrap upsert is still in
        // flight) — treat as never onboarded so first-run flows still trigger.
        set({ hasOnboarded: false });
      }
      
      if (supplyData) {
        const supplyMap: Record<string, number> = {};
        for (const row of supplyData) {
          supplyMap[row.card_id_rarity] = row.supply;
        }
        set({ supplyMap });
      }

      if (vault) {
        const { fetchAllCards, findCardWithFallback } = await import('../services/vaultService');
        const { isBombshellCard } = await import('../utils/bombshellCards');
        const pool = await fetchAllCards();
        // Weekly Audius cards aren't 365 days; load their titles and art first.
        const { loadAudiusCardDetails } = await import('../lib/audiusCards');
        await loadAudiusCardDetails(vault.map(c => c.card_id)).catch(() => undefined);
        mappedCards = vault.map(c => {
           const isBombshell = isBombshellCard(c);
           const coverArtwork = c.cover_artwork || c.coverArtwork || c.fingerprint || (c.proof && typeof c.proof === 'object' ? c.proof.cover_artwork : undefined);
           const parent = findCardWithFallback(pool, c.card_id, c.rarity, isBombshell, coverArtwork);
           const sanitizedProof = (typeof c.proof === 'string' && (c.proof === 'proof_of_first' || c.proof === 'proof_of_listen')) ? c.proof : null;

           return {
             id: c.id,
             cardId: parent.id,
             card: { ...parent, rarity: c.rarity, cardSet: cardSetOf(c, isBombshell) },
             cardSet: cardSetOf(c, isBombshell),
             coverArtwork: parent.coverArtwork,
             source: c.source,
             claimedAt: c.claimed_at,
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
      }

      const validMappedCards = mappedCards.filter(c => c && c.card);
      const currentBurns = profileRes?.data?.total_burns ?? (parseInt(localStorage.getItem('th3vault_total_burns') || '0', 10) || 0);
      const calculatedScore = calculatePrestigeScore(validMappedCards, currentStreak, currentPulls, currentBurns);
      if (!(await stillSignedIn())) return;
      // Single set to update collection and computed prestige score simultaneously
      set({ 
        collection: validMappedCards,
        totalBurns: currentBurns,
        prestigeScore: calculatedScore,
        echoPrestigeScore: calculatedScore
      });
      loaded = true;

      // --- USER PROGRESS MERGING & MIGRATION ---
      const MEDAL_ORDER = ['', 'NONE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM'] as const;
      const dbHighScores: Record<string, number> = {};
      const dbMedals: Record<string, string> = {};
      const dbFragments: Record<string, number> = {};
      const dbMilestoneClaims: Record<string, boolean> = {};
      const dbClaimedRewards: Record<string, string[]> = {};
      const dbCampaignClears: Record<string, { medal: string; score: number }> = {};

      if (gameplayRes.data) {
        for (const row of gameplayRes.data) {
          const songId = row.song_id;
          if (row.score > (dbHighScores[songId] || 0)) {
            dbHighScores[songId] = row.score;
          }
          const currentMedal = dbMedals[songId] || '';
          if (MEDAL_ORDER.indexOf(row.medal as any) > MEDAL_ORDER.indexOf(currentMedal as any)) {
            dbMedals[songId] = row.medal;
          }
        }
      }
      // The payouts ledger is the only record of score rewards. Read them through src/lib/scoreRewards.ts.
      for (const row of payoutsRes.data ?? []) (dbClaimedRewards[row.song_id] ??= []).push(row.tier);

      if (fragmentsRes.data && Array.isArray(fragmentsRes.data)) {
        for (const row of fragmentsRes.data) {
          const sId = row.song_id || row.fragment_id;
          // `amount` holds the shards; `count` is an old column that is always 0. Shards only go up, so the highest row wins.
          const cnt = Math.max(Number(row.amount) || 0, Number(row.count) || 0);
          if (sId) {
            dbFragments[sId] = Math.max(dbFragments[sId] ?? 0, cnt);
          }
        }
      }

      if (milestonesRes.data && Array.isArray(milestonesRes.data)) {
        for (const row of milestonesRes.data) {
          const rawMonth = row.month_num ?? (row.chapter ? parseInt(String(row.chapter).replace(/\D/g, ''), 10) || row.chapter : 1);
          const month = typeof rawMonth === 'number' ? rawMonth : (parseInt(String(rawMonth), 10) || 1);
          const rawMIdx = row.milestone_num ?? row.milestone_index ?? 0;
          const mIdx = typeof rawMIdx === 'number' ? rawMIdx : (parseInt(String(rawMIdx), 10) || 0);
          if (month && mIdx) {
            const claimKey = `campaign_claimed_${month}_${mIdx}`;
            dbMilestoneClaims[claimKey] = true;
          }
        }
      }

      if (campaignClearsRes.data && Array.isArray(campaignClearsRes.data)) {
        for (const row of campaignClearsRes.data) {
          if (row.song_id) dbCampaignClears[row.song_id] = { medal: row.medal || 'NONE', score: row.score || 0 };
        }
      }

      const finalHighScores = { ...dbHighScores };
      const finalMedals = { ...dbMedals };
      const finalFragments = { ...dbFragments };
      const finalMilestoneClaims = { ...dbMilestoneClaims };
      const finalClaimedRewards = { ...dbClaimedRewards };
      const finalCampaignClears = { ...dbCampaignClears };

      // Local campaign keys belong to whichever account last loaded on this
      // browser. If that was someone else (no sign-out in between), drop them
      // so they aren't merged into this account. Unowned keys are guest
      // progress and carry over to the account.
      const CAMPAIGN_OWNER_KEY = 'campaign_progress_owner';
      const campaignOwner = localStorage.getItem(CAMPAIGN_OWNER_KEY);
      if (campaignOwner && campaignOwner !== userId) {
        const stale: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k?.startsWith('campaign_clear_')) stale.push(k);
        }
        stale.forEach(k => localStorage.removeItem(k));
        localStorage.removeItem('campaign_progress_seeded_v1');
      }
      localStorage.setItem(CAMPAIGN_OWNER_KEY, userId);

      // Scan local storage for migration to DB
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;

        if (key.startsWith('hs_')) {
          const songId = key.substring(3);
          const localScore = parseInt(localStorage.getItem(key) || '0', 10);
          const dbScore = dbHighScores[songId] || 0;
          if (localScore > dbScore) {
            // Display-only: local high scores are never auto-submitted to the
            // leaderboard. A score only reaches the DB through a real gameplay
            // session calling submitGameplayRecord (the server-authoritative
            // submit_score RPC). This closes the localStorage forgery path.
            finalHighScores[songId] = localScore;
          }
        } else if (key.startsWith('medal_')) {
          const songId = key.substring(6);
          const localMedal = localStorage.getItem(key) || '';
          const dbMedal = dbMedals[songId] || '';
          if (MEDAL_ORDER.indexOf(localMedal as any) > MEDAL_ORDER.indexOf(dbMedal as any)) {
            finalMedals[songId] = localMedal;
          }
        } else if (key.startsWith('fragments_')) {
          const songId = key.substring(10);
          const localCount = parseInt(localStorage.getItem(key) || '0', 10);
          const dbCount = dbFragments[songId] || 0;
          if (localCount > dbCount) {
            finalFragments[songId] = localCount;
            syncUserFragmentToDb(userId, songId, localCount);
          }
        } else if (key.startsWith('campaign_clear_')) {
          // Local clears the DB lacks (or holds at a lower medal/score) are pushed up.
          const songId = key.substring(15);
          let local: { medal: string; score: number } | null = null;
          try { local = JSON.parse(localStorage.getItem(key) || 'null'); } catch { /* ignore */ }
          if (songId && local) {
            const db = dbCampaignClears[songId];
            const localMedal = local.medal || 'NONE';
            const localScore = local.score || 0;
            const medalBetter = !db || MEDAL_ORDER.indexOf(localMedal as any) > MEDAL_ORDER.indexOf(db.medal as any);
            const scoreBetter = !db || localScore > db.score;
            if (medalBetter || scoreBetter) {
              finalCampaignClears[songId] = {
                medal: medalBetter ? localMedal : db!.medal,
                score: Math.max(localScore, db?.score ?? 0),
              };
              syncCampaignClearToDb(userId, songId, localMedal, localScore);
            }
          }
        } else if (key.startsWith('campaign_claimed_')) {
          const parts = key.split('_');
          if (parts.length === 4) {
            const monthNum = parseInt(parts[2], 10);
            const milestoneNum = parseInt(parts[3], 10);
            if (localStorage.getItem(key) === 'true' && !dbMilestoneClaims[key]) {
              finalMilestoneClaims[key] = true;
              syncMilestoneClaimToDb(userId, monthNum, milestoneNum);
            }
          }
        }
      }

      // Migrate guest vault collection cards if any exist
      try {
        const guestCollectionStr = localStorage.getItem('guest_vault_collection');
        if (guestCollectionStr) {
          const guestCards: OwnedCard[] = JSON.parse(guestCollectionStr);
          if (Array.isArray(guestCards) && guestCards.length > 0) {
            console.log(`[Migrate] Migrating ${guestCards.length} temp guest cards to user account (${userId})...`);
            for (const gc of guestCards) {
              if (gc && gc.cardId) {
                const { error } = await supabase.from('user_cards').insert({
                  user_id: userId,
                  card_id: gc.cardId,
                  rarity: gc.card?.rarity || 'common',
                  source: gc.source || 'daily_claim',
                  claimed_at: gc.claimedAt || new Date().toISOString(),
                  edition: gc.edition || 1,
                  max_supply: gc.maxSupply || 100,
                  proof: gc.proof || null,
                  ultra_reward: gc.ultraReward || false,
                  fingerprint: gc.fingerprint || null
                });
                if (error) console.warn('[Migrate] Failed to sync guest card:', error.message);
              }
            }
            // Clear temp guest collection after migration
            localStorage.removeItem('guest_vault_collection');
          }
        }
      } catch (err) {
        console.warn('[Migrate] Error migrating guest cards:', err);
      }

      // ── Award Play shard self-heal ──────────────────────────────────────
      // Shards grant at pack-open time, but pulls from before the Oct 3
      // economy (or a failed sync) can leave a song short of the shards its
      // owned cards earned. Recompute the floor from the owned collection and
      // top up anything below it. Additive only, capped at 10 per song, never
      // reduces an existing count. Echo cards are excluded: burns don't grant.
      {
        const SHARD_GAIN_BY_RARITY: Record<string, number> = {
          common: 2, uncommon: 3, rare: 5, legendary: 10, mythic: 10
        };
        const ownedFloor: Record<string, number> = {};
        for (const oc of validMappedCards) {
          if (!oc?.card || oc.isEcho) continue;
          const key = (oc.card as { id?: string }).id;
          if (!key) continue;
          const gain = SHARD_GAIN_BY_RARITY[String(oc.card.rarity || 'common').toLowerCase()] ?? 0;
          if (gain > 0) ownedFloor[key] = Math.min(10, (ownedFloor[key] ?? 0) + gain);
        }
        const healWrites: Promise<void>[] = [];
        for (const [songId, floor] of Object.entries(ownedFloor)) {
          if (floor > (finalFragments[songId] ?? 0)) {
            finalFragments[songId] = floor;
            healWrites.push(syncUserFragmentToDb(userId, songId, floor));
          }
        }
        if (healWrites.length > 0) {
          console.log(`[ShardHeal] Topping up ${healWrites.length} song(s) from owned collection.`);
          Promise.allSettled(healWrites).then((results) => {
            const failed = results.filter(r => r.status === 'rejected').length;
            if (failed > 0) console.warn(`[ShardHeal] ${failed} shard sync(s) failed; will retry next login.`);
          });
        }
      }

      // Keep localStorage in sync with merged database state
      Object.entries(finalHighScores).forEach(([songId, score]) => {
        localStorage.setItem(`hs_${songId}`, String(score));
      });
      Object.entries(finalMedals).forEach(([songId, medal]) => {
        localStorage.setItem(`medal_${songId}`, medal);
      });
      Object.entries(finalFragments).forEach(([songId, count]) => {
        localStorage.setItem(`fragments_${songId}`, String(count));
      });
      Object.entries(finalMilestoneClaims).forEach(([k, val]) => {
        if (val) localStorage.setItem(k, 'true');
      });
      Object.entries(finalCampaignClears).forEach(([songId, rec]) => {
        localStorage.setItem(`campaign_clear_${songId}`, JSON.stringify(rec));
      });
      // Campaign progress already exists on the account, so the one-time
      // carry-over from on-demand plays has happened on another device.
      if (Object.keys(dbCampaignClears).length > 0) {
        localStorage.setItem('campaign_progress_seeded_v1', '1');
      }

      set({
        highScores: finalHighScores,
        medals: finalMedals,
        fragments: finalFragments,
        milestoneClaims: finalMilestoneClaims,
        campaignClears: finalCampaignClears,
        claimedRewards: finalClaimedRewards,
      });

    } catch (err) {
      console.error('[Vault] Load failed:', err);
    } finally {
      if (loaded) set({ isLoading: false, hasLoadedData: true, loadFailed: false, loadedUserId: userId });
      // Keep whatever was already on screen, and leave it open to be tried again.
      else set({ isLoading: false, ...(await stillSignedIn() ? { loadFailed: true } : {}) });
      if (vaultLoad === thisLoad) vaultLoad = null;
      finish();
    }
  },

  completeOnboarding: async () => {
    // Set local state synchronously first to instantly transition away from the onboarding flow
    set({ hasOnboarded: true });

    try {
      const session = await supabase.auth.getSession();
      const userId = session.data.session?.user.id;
      if (userId) {
        // Upsert (not update): the profile row may not exist yet if the
        // anonymous bootstrap upsert is still in flight.
        const { error } = await supabase.from('profiles').upsert({ id: userId, has_onboarded: true });
        if (error) {
          console.warn('[completeOnboarding] Failed to update has_onboarded in DB:', error.message);
        }
      }
    } catch (err) {
      console.warn('[completeOnboarding] Error during Supabase update:', err);
    }
  },

  updateSettings: async (newSettings) => {
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    const currentSettings = get().settings;
    const merged = { ...currentSettings, ...newSettings };

    set({ settings: merged });
    persistSettings(merged);

    // Update LocalStorage cache
    if (newSettings.audioOffset !== undefined) localStorage.setItem("opt_audioOffset", String(merged.audioOffset));
    if (newSettings.laneKeys !== undefined) {
      localStorage.setItem("opt_laneKey_0", merged.laneKeys[0]);
      localStorage.setItem("opt_laneKey_1", merged.laneKeys[1]);
      localStorage.setItem("opt_laneKey_2", merged.laneKeys[2]);
    }
    if (newSettings.laneAltKeys !== undefined && merged.laneAltKeys) {
      merged.laneAltKeys.forEach((k, i) => localStorage.setItem(`opt_laneAltKey_${i}`, k));
    }
    if (newSettings.laneColors !== undefined) {
      localStorage.setItem("opt_laneColor_0", merged.laneColors[0]);
      localStorage.setItem("opt_laneColor_1", merged.laneColors[1]);
      localStorage.setItem("opt_laneColor_2", merged.laneColors[2]);
    }
    if (newSettings.noteTheme !== undefined) localStorage.setItem("opt_noteTheme", merged.noteTheme);
    if (newSettings.cardSkin !== undefined) localStorage.setItem("opt_cardSkin", merged.cardSkin);
    if (newSettings.cardBack !== undefined) localStorage.setItem("opt_cardBack", merged.cardBack);
    if (newSettings.gameBackground !== undefined) localStorage.setItem("opt_gameBackground", merged.gameBackground);
    if (newSettings.gameTrack !== undefined && merged.gameTrack) localStorage.setItem("opt_gameTrack", merged.gameTrack);
    if (newSettings.backgroundBlur !== undefined) localStorage.setItem("opt_backgroundBlur", String(merged.backgroundBlur));
    if (newSettings.hudMisses !== undefined) localStorage.setItem("opt_hudMisses", String(merged.hudMisses));
    if (newSettings.comboDisplay !== undefined) localStorage.setItem("opt_comboDisplay", String(merged.comboDisplay));
    if (newSettings.judgmentText !== undefined) localStorage.setItem("opt_judgmentText", String(merged.judgmentText));
    if (newSettings.bgMusic !== undefined) localStorage.setItem("opt_bgMusic", String(merged.bgMusic));
    if (newSettings.sfxEnabled !== undefined) localStorage.setItem("opt_sfxEnabled", String(merged.sfxEnabled));
    if (newSettings.sfxVolume !== undefined) localStorage.setItem("opt_sfxVolume", String(merged.sfxVolume));
    if (newSettings.musicVolume !== undefined) localStorage.setItem("opt_musicVolume", String(merged.musicVolume));
    if (newSettings.haptics !== undefined) localStorage.setItem("opt_haptics", String(merged.haptics));
    if (newSettings.missSystem !== undefined) localStorage.setItem("opt_missSystem", String(merged.missSystem));
    if (newSettings.slideshowThreshold !== undefined) localStorage.setItem("opt_slideshowThreshold", String(merged.slideshowThreshold));
    if (newSettings.slideshowIsolate !== undefined) localStorage.setItem("opt_slideshowIsolate", String(merged.slideshowIsolate));
    if (newSettings.slideshowBrackets !== undefined) localStorage.setItem("opt_slideshowBrackets", String(merged.slideshowBrackets));
    if (newSettings.slideshowMode !== undefined) localStorage.setItem("opt_slideshowMode", String(merged.slideshowMode));
    if (newSettings.povMode !== undefined) localStorage.setItem("opt_povMode", String(merged.povMode));
    if (newSettings.stagePovSwitch !== undefined) localStorage.setItem("opt_stagePovSwitch", String(merged.stagePovSwitch));
    if (newSettings.renderResolution !== undefined) localStorage.setItem("opt_renderResolution", String(merged.renderResolution));
    if (newSettings.gfxLevel !== undefined) localStorage.setItem("opt_gfxLevel", String(merged.gfxLevel));
    if (newSettings.fpsTarget !== undefined) localStorage.setItem("opt_fpsTarget", String(merged.fpsTarget));
    if (newSettings.particleDensity !== undefined) localStorage.setItem("opt_particleDensity", String(merged.particleDensity));
    if (newSettings.bloomGlow !== undefined) localStorage.setItem("opt_bloomGlow", String(merged.bloomGlow));
    if (newSettings.autoQuality !== undefined) localStorage.setItem("opt_autoQuality", String(merged.autoQuality));
    if (newSettings.bgAnimation !== undefined) localStorage.setItem("opt_bgAnimation", String(merged.bgAnimation));
    if (newSettings.legacyGraphics !== undefined) localStorage.setItem("opt_legacyGraphics", String(merged.legacyGraphics));
    if (newSettings.visualizerShape !== undefined) localStorage.setItem("opt_visualizerShape", String(merged.visualizerShape));
    if (newSettings.visualizerTheme !== undefined) localStorage.setItem("opt_visualizerTheme", String(merged.visualizerTheme));
    if (newSettings.visualizerPlaylistMode !== undefined) localStorage.setItem("opt_visualizerPlaylistMode", String(merged.visualizerPlaylistMode));
    if (newSettings.visualizerRepeatMode !== undefined) localStorage.setItem("opt_visualizerRepeatMode", String(merged.visualizerRepeatMode));
    if (newSettings.chartVariant !== undefined) localStorage.setItem("opt_chartVariant", String(merged.chartVariant));

    if (userId) {
      const { error } = await supabase.from('profiles').update({ settings: merged }).eq('id', userId);
      if (error) console.error("[Sync] Error updating settings in Supabase:", error.message);
    }
  },

  updateProgression: async (newProgression) => {
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user?.id;
    const currentProgression = get().progression;
    const merged = { ...currentProgression, ...newProgression };

    set({ progression: merged });

    // Update LocalStorage cache
    if (newProgression.tutorialCompleted !== undefined) localStorage.setItem("pim_tutorial_completed", String(merged.tutorialCompleted));
    if (newProgression.seenWelcomeModal !== undefined) localStorage.setItem("rc2_seen_key", merged.seenWelcomeModal ? "1" : "0");
    if (newProgression.noteGenerationSource !== undefined) localStorage.setItem("opt_noteGenerationSource", merged.noteGenerationSource);

    if (userId) {
      const { error } = await supabase.from('profiles').update({ progression: merged }).eq('id', userId);
      if (error) console.error("[Sync] Error updating progression in Supabase:", error.message);
    }
  },

  updateCheats: async (newCheats) => {
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user?.id;
    const currentCheats = get().unlockedCheats;
    const merged = { ...currentCheats, ...newCheats };

    set({ unlockedCheats: merged });

    // Update LocalStorage cache
    if (newCheats.noclip !== undefined) localStorage.setItem("opt_unlocked_noclip", String(merged.noclip));
    if (newCheats.iddqd !== undefined) localStorage.setItem("opt_unlocked_iddqd", String(merged.iddqd));
    if (newCheats.povChanger !== undefined) localStorage.setItem("opt_unlocked_pov", String(merged.povChanger));
    if (newCheats.stunnerSection !== undefined) localStorage.setItem("opt_unlocked_stunner_section", String(merged.stunnerSection));
    if (newCheats.freeStella !== undefined) localStorage.setItem("opt_free_stella_unlocked", String(merged.freeStella));
    if (newCheats.chartEditions !== undefined) localStorage.setItem("opt_unlocked_chart_editions", String(merged.chartEditions));
    if (newCheats.purchasedStunners !== undefined) localStorage.setItem("opt_purchased_stunners", JSON.stringify(merged.purchasedStunners));

    if (userId) {
      const { error } = await supabase.from('profiles').update({ unlocked_cheats: merged }).eq('id', userId);
      if (error) console.error("[Sync] Error updating cheats in Supabase:", error.message);
    }
  },

  syncHighScore: async (songId, score, accuracy, maxCombo, medal, telemetry, runToken) => {
    set((state) => {
      const current = state.highScores[songId] || 0;
      if (score > current) {
        return { highScores: { ...state.highScores, [songId]: score } };
      }
      return {};
    });

    const session = await supabase.auth.getSession();
    const user = session.data.session?.user;
    const isAnon = !user || user.is_anonymous || user.app_metadata?.provider === 'anonymous';
    const currentUsername = get().username;

    // Only record to database if user is connected (not anonymous), has a registered username, and has a positive score
    if (user?.id && !isAnon && currentUsername && score > 0) {
      try {
        const { error: submitErr } = await submitGameplayRecord({
          songId,
          score,
          accuracy,
          maxCombo,
          medal,
          packRewarded: false,
          rewardTier: 'none',
          telemetry: telemetry || null,
          runToken: runToken ?? undefined
        });
        if (submitErr) {
          console.warn('Failed to sync high score via submit_score RPC:', submitErr);
        }
      } catch (err) {
        console.warn('Failed to sync high score to database:', err);
      }
    }
  },

  syncMedal: async (songId, medal) => {
    const MEDAL_ORDER = ['', 'NONE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM'] as const;
    set((state) => {
      const current = state.medals[songId] || '';
      if (MEDAL_ORDER.indexOf(medal as any) > MEDAL_ORDER.indexOf(current as any)) {
        return { medals: { ...state.medals, [songId]: medal } };
      }
      return {};
    });
    // Medals are saved with actual gameplay scores in syncHighScore to avoid duplicate zero-score rows
  },

  syncFragments: async (songId, count) => {
    set((state) => ({
      fragments: { ...state.fragments, [songId]: count }
    }));

    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    if (userId) {
      await syncUserFragmentToDb(userId, songId, count);
    }
  },

  syncMilestoneClaim: async (monthNum, milestoneNum) => {
    const claimKey = `campaign_claimed_${monthNum}_${milestoneNum}`;
    set((state) => ({
      milestoneClaims: { ...state.milestoneClaims, [claimKey]: true }
    }));

    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    if (userId) {
      await syncMilestoneClaimToDb(userId, monthNum, milestoneNum);
    }
  },

  syncCampaignClear: async (songId, medal, score) => {
    set((state) => ({
      campaignClears: { ...state.campaignClears, [songId]: { medal, score } }
    }));

    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    if (userId) {
      await syncCampaignClearToDb(userId, songId, medal, score);
    }
  },

  syncClaimedRewards: (songId, tiers) => {
    set((state) => {
      const current = state.claimedRewards[songId] || [];
      const next = Array.from(new Set([...current, ...tiers]));
      return {
        claimedRewards: { ...state.claimedRewards, [songId]: next }
      };
    });
  },

  unlockSkin: async (skinId, cost) => {
    const state = get();
    if (state.tokenBalance < cost) {
      alert(`Not enough V⚡ sparks. You need ${cost} V⚡ and have ${state.tokenBalance}.`);
      return false;
    }
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    if (!userId) {
      // Local storage fallback for guest/unauthenticated users
      const localUnlocked = JSON.parse(localStorage.getItem('local_unlocked_skins') || '["original", "glitch", "glass"]');
      if (!localUnlocked.includes(skinId)) {
        localUnlocked.push(skinId);
        localStorage.setItem('local_unlocked_skins', JSON.stringify(localUnlocked));
      }
      set((state) => ({
        tokenBalance: state.tokenBalance - cost,
        unlockedSkins: localUnlocked,
      }));
      return true;
    }

    // Server-priced unlock: the price comes from skin_catalog, not from `cost`.
    const { data, error } = await supabase.rpc('unlock_skin', { p_skin_id: skinId });
    if (error) {
      console.error('Error unlocking skin:', error);
      alert(/insufficient/i.test(error.message)
        ? `Not enough V⚡ sparks. ${error.message.replace(/^.*?:\s*/, '')}`
        : 'Couldn\'t unlock that skin. Try again.');
      void get().refreshTokenBalance();
      return false;
    }

    const result = (data || {}) as { tokens?: number; unlocked_skins?: string[] };
    set((s) => ({
      unlockedSkins: Array.isArray(result.unlocked_skins) ? result.unlocked_skins : [...s.unlockedSkins, skinId],
      tokenBalance: typeof result.tokens === 'number' ? result.tokens : s.tokenBalance - cost,
    }));
    return true;
  },

  addTokens: async (amount: number) => {
    const state = get();
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    const nextTokens = state.tokenBalance + amount;

    set({ tokenBalance: nextTokens });
    try {
      localStorage.setItem('pim_token_balance', String(nextTokens));
    } catch {}

    // Local display only. profiles.tokens is server-managed: for signed-in players the
    // server has already credited the amount (e.g. vault-engine burnCard), so re-sync.
    if (userId) {
      await get().refreshTokenBalance();
    }
  },

  refreshTokenBalance: async () => {
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    if (!userId) return;
    const { data, error } = await supabase.from('profiles').select('tokens').eq('id', userId).maybeSingle();
    if (error || !data) return;
    const tokens = Number((data as { tokens?: number }).tokens) || 0;
    set({ tokenBalance: tokens });
    try {
      localStorage.setItem('pim_token_balance', String(tokens));
    } catch {}
  },

  claimOnboardingBonus: async () => {
    const session = await supabase.auth.getSession();
    if (!session.data.session?.user.id) {
      // No session at all: local-only welcome tokens, as before.
      await get().addTokens(50);
      return;
    }
    const { data, error } = await supabase.rpc('claim_onboarding_bonus');
    if (error) {
      console.error('[Onboarding] Bonus claim failed:', error.message);
      return;
    }
    const tokens = Number((data as { tokens?: number } | null)?.tokens);
    if (Number.isFinite(tokens)) {
      set({ tokenBalance: tokens });
      try {
        localStorage.setItem('pim_token_balance', String(tokens));
      } catch {}
    }
  },

  updateProfile: async (newDisplayName: string, newAvatarUrl?: string | null, newUsername?: string | null) => {
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    if (!userId) return;

    const updates: Record<string, any> = { display_name: newDisplayName };
    if (newAvatarUrl !== undefined) {
      updates.avatar_url = newAvatarUrl;
    }
    if (newUsername !== undefined) {
      updates.username = newUsername;
    }

    const { error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', userId);

    if (error) {
      console.error('[Profile] Error updating profile:', error.message);
      throw error;
    }

    set({
      displayName: newDisplayName,
      ...(newAvatarUrl !== undefined ? { avatarUrl: newAvatarUrl } : {}),
      ...(newUsername !== undefined ? { username: newUsername } : {}),
    });
  },

  resetToBlankSlate: () => set({
    dailyCard: null,
    hasClaimed: false,
    collection: [],
    prestigeScore: 0,
    echoPrestigeScore: 0,
    revealCards: [],
    isRevealing: false,
    revealPackMeta: null,
    isLoading: false,
    hasLoadedData: false,
    loadFailed: false,
    loadedUserId: null,
    tokenBalance: 0,
    supplyMap: {},
    dailyLimits: { standard: 0, premium: 0 },
    hasOnboarded: false,
    streakCount: 0,
    totalPulls: 0,
    pullsSinceRarePlus: 0,
    totalBurns: 0,
    equippedCardId: null,
    unlockedSkins: ["original", "glitch", "glass"],
    displayName: null,
    username: null,
    avatarUrl: null,
    optionsModalOpen: false,
    commandPaletteOpen: false,
    settings: hydrateSettings(),
    progression: {
      tutorialCompleted: false,
      seenWelcomeModal: false,
      noteGenerationSource: "auto",
      rewardTiers: {},
    },
    unlockedCheats: {
      noclip: false,
      iddqd: false,
      povChanger: false,
      stunnerSection: false,
      freeStella: false,
      chartEditions: false,
      purchasedStunners: [],
    },
    highScores: {},
    medals: {},
    fragments: {},
    milestoneClaims: {},
  campaignClears: {},
    claimedRewards: {},
  }),
}));

