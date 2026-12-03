// Chapter: one month told as a story through its tracks. A prologue line from
// the lyrics opens it, the mood arc shows how the month moves, and the tracks
// play out as three acts (plus bonus stages as an epilogue). Each act opens
// with its story in three lines (where it starts, where the mood turns, where
// it lands); only the act you're in is expanded to its full track list. Each
// track shows its hook line with its highlight words lit. The sticky play bar always sits
// above the phone dock, so the next track is one tap away on any screen.
//
// In a monthly Playgama build (PLAYGAMA_MONTH) this is the whole game: no
// campaign/vault links, card locks or pack rewards; bonus songs also open by
// rewarded ad or the month's bundle, and a platinum run shows the song's
// Bombshell artwork during play.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Lock, Pause, Play, Film, CheckCircle2, Gift, Sparkles, Trophy, X, Settings, Info, Flag, Headphones, BookOpen, Share2, Cpu, Layers, Footprints } from 'lucide-react';
import { loadCatalog, isSongTimeLocked, getModifierForSong, type GameSong } from '@/game/api';
import { getMedalForSong, getHighScore } from '@/game/progress';
import { CHAPTERS, calculateCampaignDifficulty, chapterLabel, chapterMeta, levelToTier, GREATEST_HITS_MONTH } from '@/game/campaign';
import { audioManager } from '@/game/audio';
import { useVaultStore, ownsCardForDay } from '@/store/useVaultStore';
import { purchasePack } from '@/services/vaultService';
import { PACK_CONFIGS } from '@/utils/rarity';
import { formatDate } from '@/utils/dayCalc';
import {
  chapterProgress, getMonthStory, getTrackStory, hasClearedSong, isStageUnlocked, songsForMonth, MOOD_LABEL,
  type ChapterAct, type MonthStory,
} from '@/game/chapterStory';
import { Highlighted, MoodArc, WordChips } from './storyParts';
import {
  PLAYGAMA_MONTH, BONUS_PRODUCT_ID, BONUS_UNLOCK_EVENT,
  isBonusSongBought, canUnlockWithAd, canBuyBundle, unlockSongWithAd, buyBonusBundle,
} from '@/platform/playgama/month';
import { getProductPrice } from '@/platform/playgama/bridge';
import { bombshellArtFor, prepareMonthRun, prepareTutorialRun } from '@/pages/month/startRun';
import { PG_TUTORIAL_ID, isTutorialDone } from '@/platform/playgama/tutorialTrack';
import { hideBroken } from './hideBroken';
import { ArcadeBackdrop, SlamTitle, StageWipe } from './arcade';
import MonthOptions from '@/pages/month/MonthOptions';
import MonthAbout from '@/pages/month/MonthAbout';
import { hasWarpWhistle } from '@/game/secret/warp';
import { runnerMapPath } from '@/game/secret/runnerProgress';
import MonthSong from '@/pages/month/MonthSong';
import MonthEndings from '@/pages/month/MonthEndings';
import MonthAlbum from '@/pages/month/album/MonthAlbum';
import PackReveal from '@/pages/month/album/PackReveal';
import { ALBUM_ON, ALBUM_EVENT, unopenedPacks } from '@/platform/playgama/album';
import MonthStoryPanel from '@/pages/month/MonthStoryPanel';
import MonthShare from '@/pages/month/MonthShare';
import { monthSummary, shareFileName } from '@/pages/month/shareSummary';
import { achievementStates, syncAchievements } from '@/platform/playgama/achievements';
import { drawProgressCard, progressText } from '@/platform/playgama/shareCard';
import { isStorySeen, routeThroughStory } from '@/platform/playgama/storyScenes';
import { bestFor, hasFirstFinish, levelForMode, MODE_LABEL, nextRunMode, setChosenMode, type RunMode } from '@/platform/playgama/runMode';
import { endingStates } from '@/platform/playgama/endings';
import {
  getMonthEntries, monthLeaderboardKind, monthTotal, showMonthPopup, submitMonthScore, type LeaderboardRow,
} from '@/platform/playgama/monthLeaderboard';
import '@/styles/stageShell.css';
import '@/styles/campaignStory.css';
import '@/styles/campaignArcade.css';
import '@/styles/monthBoard.css';
import { t } from '@/i18n';

const MEDAL_COLOR: Record<string, string> = {
  PLATINUM: '#39FF14', GOLD: '#E5B800', SILVER: '#A0AABB', BRONZE: '#C97A3A',
};
const MILESTONES = [
  { n: 1 as const, label: '5 clears', need: (_total: number) => 5 },
  { n: 2 as const, label: '15 clears', need: (_total: number) => 15 },
  { n: 3 as const, label: 'All clears', need: (total: number) => total },
];

const pad = (n: number) => String(n).padStart(2, '0');
const MONTH_BUILD = PLAYGAMA_MONTH > 0;
/** selectedIdx of the monthly build's tutorial node, the first tile of week 1 before track 1. */
const TUTORIAL_IDX = -1;

const sfx = (v = 0.12) => audioManager.playSfx('tap_nav', v);
/** Columns of the monthly build's track grid (set in monthBoard.css). */
function gridCols(): number {
  const grid = document.querySelector('.mb-tracks');
  return (grid && parseInt(getComputedStyle(grid).getPropertyValue('--cols'), 10)) || 1;
}

interface WeekPage {
  label: string;
  /** Index range into the chapter's songs (regular, then bonus). */
  /** Short tab text: W1, W2… (or the first week number in the greatest hits). */
  tab: string;
  start: number;
  end: number;
  bonus?: boolean;
}

const WEEK_LEN = 7;

/**
 * Weeks of seven tracks (the last one shorter), then one page for the bonus songs.
 * In the greatest hits each track is already a week, so a page holds weeks 1 to 7, 8 to 14…
 */
function weekPages(regular: GameSong[], bonus: GameSong[], greatestHits = false): WeekPage[] {
  const pages: WeekPage[] = [];
  for (let start = 0; start < regular.length; start += WEEK_LEN) {
    const end = Math.min(regular.length, start + WEEK_LEN);
    pages.push(greatestHits
      ? { label: t('Weeks {from} to {to}', { from: start + 1, to: end }), tab: String(start + 1), start, end }
      : { label: t('Week {n}', { n: pages.length + 1 }), tab: t('W{n}', { n: pages.length + 1 }), start, end });
  }
  if (bonus.length) pages.push({ label: t('Bonus'), tab: '★', start: regular.length, end: regular.length + bonus.length, bonus: true });
  return pages;
}

type ActStoryData = Omit<ChapterAct, 'act'>;

interface ActGroup {
  key: string;
  label: string;
  act?: ActStoryData & { act?: string };
  songs: GameSong[];
  startIdx: number;
  bonus: boolean;
}

export default function ChapterStory() {
  const { month } = useParams<{ month: string }>();
  const [, setLocation] = useLocation();
  const monthNum = MONTH_BUILD ? PLAYGAMA_MONTH : Math.min(12, Math.max(1, parseInt(month ?? '1', 10) || 1));
  const meta = chapterMeta(monthNum);
  const prev = CHAPTERS.find((c) => c.month === monthNum - 1);
  const next = CHAPTERS.find((c) => c.month === monthNum + 1);
  const story = getMonthStory(monthNum);

  const [songs, setSongs] = useState<GameSong[] | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [claimed, setClaimed] = useState<Record<number, boolean>>({});
  // Acts the player opened or closed by hand; otherwise only the act holding the selected track is open.
  const [actOpen, setActOpen] = useState<Record<string, boolean>>({});
  // Monthly build: bumped when a bonus song is bought or unlocked by ad, to re-read unlocks.
  const [unlockRev, setUnlockRev] = useState(0);
  const [unlocking, setUnlocking] = useState(false);
  const [bundlePrice, setBundlePrice] = useState<string | null>(null);
  // Monthly build: Playgama leaderboard (only where the portal offers one).
  const lbKind = MONTH_BUILD ? monthLeaderboardKind() : 'not_available';
  const [lbOpen, setLbOpen] = useState(false);
  // Monthly build: the mode regular runs start in (intro until the first finish, then the player's pick).
  const [runMode, setRunModeState] = useState<RunMode>(() => (MONTH_BUILD ? nextRunMode() : 'standard'));
  const pickMode = (m: Exclude<RunMode, 'intro'>) => {
    sfx(0.15);
    setChosenMode(m);
    setRunModeState(m);
  };
  const [panel, setPanel] = useState<'options' | 'about' | 'song' | 'endings' | 'story' | 'share' | 'album' | 'packs' | null>(null);
  // Chapter Album (album builds): unopened packs wait behind the header's Album button.
  const [packCount, setPackCount] = useState(() => (ALBUM_ON ? unopenedPacks().length : 0));
  useEffect(() => {
    if (!ALBUM_ON) return;
    const sync = () => setPackCount(unopenedPacks().length);
    window.addEventListener(ALBUM_EVENT, sync);
    return () => window.removeEventListener(ALBUM_EVENT, sync);
  }, []);
  const [lbRows, setLbRows] = useState<LeaderboardRow[] | null>(null);
  const openLeaderboard = async () => {
    sfx(0.15);
    if (lbKind === 'native_popup') { await showMonthPopup(); return; }
    setLbOpen(true);
    setLbRows(null);
    await submitMonthScore();
    setLbRows(await getMonthEntries());
  };

  const collection = useVaultStore((s) => s.collection);
  const loadVaultData = useVaultStore((s) => s.loadVaultData);
  const equippedCardId = useVaultStore((s) => s.equippedCardId);
  const setEquippedCardId = useVaultStore((s) => s.setEquippedCardId);
  const milestoneClaims = useVaultStore((s) => s.milestoneClaims);
  const claimedRewards = useVaultStore((s) => s.claimedRewards);

  // Preview audio
  const previewRef = useRef<HTMLAudioElement | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const stopPreview = useCallback(() => {
    const a = previewRef.current;
    if (a) {
      a.pause();
      a.src = '';
      try { a.load(); } catch { /* ignore */ }
    }
    previewRef.current = null;
    setPreviewing(false);
  }, []);
  useEffect(() => stopPreview, [stopPreview]);

  useEffect(() => {
    if (MONTH_BUILD) return;
    loadVaultData().catch((err) => console.warn('Failed to load vault data', err));
  }, [loadVaultData]);

  useEffect(() => {
    if (!MONTH_BUILD) return;
    const bump = () => setUnlockRev((r) => r + 1);
    window.addEventListener(BONUS_UNLOCK_EVENT, bump);
    if (canBuyBundle()) getProductPrice(BONUS_PRODUCT_ID).then(setBundlePrice);
    return () => window.removeEventListener(BONUS_UNLOCK_EVENT, bump);
  }, []);

  useEffect(() => {
    const next: Record<number, boolean> = {};
    for (const m of [1, 2, 3]) {
      const key = `campaign_claimed_${monthNum}_${m}`;
      next[m] = !!milestoneClaims[key] || localStorage.getItem(key) === 'true';
    }
    setClaimed(next);
  }, [monthNum, milestoneClaims]);

  useEffect(() => {
    let alive = true;
    setSongs(null);
    setActOpen({});
    stopPreview();
    loadCatalog().then((catalog) => {
      if (!alive) return;
      const list = songsForMonth(catalog, monthNum);
      setSongs(list);
      const p = chapterProgress(list, meta);
      const lastId = sessionStorage.getItem('campaign_last_song_id');
      const lastIdx = lastId ? list.findIndex((s) => s.id === lastId) : -1;
      const firstOpen = list.findIndex((s, i) => isStageUnlocked(i, p) && !hasClearedSong(s));
      // Monthly build: the tutorial node is optional practice. Only coming back from it lands on it;
      // finishing it lands on track 1 (a new player's Play goes straight into the opener).
      const onTutorial = MONTH_BUILD && lastId === PG_TUTORIAL_ID && !isTutorialDone();
      setSelectedIdx(onTutorial ? TUTORIAL_IDX : lastIdx !== -1 ? lastIdx : firstOpen !== -1 ? firstOpen : 0);
    });
    return () => { alive = false; };
  }, [monthNum, meta, stopPreview]);

  const progress = useMemo(() => (songs ? chapterProgress(songs, meta) : null), [songs, meta]);

  // Monthly build: the prologue plays the first time the chapter opens after the player's first
  // finished song (never before it: nothing stands between a new player and the music).
  useEffect(() => {
    if (MONTH_BUILD && songs?.length && story && hasFirstFinish() && !isStorySeen('prologue')) setLocation('/story/prologue');
  }, [songs, story, setLocation]);

  // Monthly build: send any trophies earned so far to the portal (old saves included).
  useEffect(() => {
    if (MONTH_BUILD && songs?.length && progress) void syncAchievements(songs, progress);
  }, [songs, progress]);

  // Stage unlocks, plus the monthly build's bought/ad-unlocked bonus songs (open in any order).
  const stageOpen = useCallback((idx: number) => {
    if (!songs || !progress) return false;
    if (isStageUnlocked(idx, progress)) return true;
    return MONTH_BUILD && idx >= progress.regular.length && !!songs[idx] && isBonusSongBought(songs[idx].id);
    // unlockRev: re-evaluate after a purchase or rewarded ad.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songs, progress, unlockRev]);
  // Every song in a monthly build ships with it, so release dates don't apply; the greatest
  // hits keeps them, so its last weeks open on the day each song came out.
  const timeLockedSong = (s: GameSong) => (!MONTH_BUILD || monthNum === GREATEST_HITS_MONTH) && isSongTimeLocked(s);

  // Acts: the story file's three acts over the regular tracks, then an epilogue of bonus stages.
  const groups = useMemo<ActGroup[]>(() => {
    if (!songs || !progress) return [];
    const out: ActGroup[] = [];
    const acts = story?.acts ?? [];
    if (acts.length) {
      for (const act of acts) {
        const inAct = progress.regular.filter((s) => s.day >= act.fromDay && s.day <= act.toDay);
        if (!inAct.length) continue;
        out.push({ key: act.act, label: t('Act {n}', { n: act.act }), act, songs: inAct, startIdx: songs.indexOf(inAct[0]), bonus: false });
      }
      // Tracks the acts don't cover (bonus split moved, catalog changed) still get shown.
      const covered = new Set(out.flatMap((g) => g.songs));
      const rest = progress.regular.filter((s) => !covered.has(s));
      if (rest.length) out.push({ key: 'more', label: t('Interlude'), songs: rest, startIdx: songs.indexOf(rest[0]), bonus: false });
    } else if (progress.regular.length) {
      out.push({ key: 'all', label: t('Tracks'), songs: progress.regular, startIdx: 0, bonus: false });
    }
    if (progress.bonus.length) {
      out.push({ key: 'bonus', label: t('Epilogue'), act: story?.epilogue ?? undefined, songs: progress.bonus, startIdx: progress.regular.length, bonus: true });
    }
    return out;
  }, [songs, progress, story]);

  const selected = songs?.[selectedIdx];

  const status = useMemo(() => {
    if (!songs || !progress || !selected) return null;
    const isBonus = selectedIdx >= progress.regular.length;
    const cleared = hasClearedSong(selected);
    const ownsCard = ownsCardForDay(collection, selected.day);
    const timeLocked = timeLockedSong(selected);
    const bought = MONTH_BUILD && isBonusSongBought(selected.id);
    const bonusLocked = isBonus && !progress.bonusUnlocked && !bought;
    const progLocked = !stageOpen(selectedIdx);
    // Replays need the song's card in the vault; the monthly build has no vault.
    const cardLocked = !MONTH_BUILD && cleared && !ownsCard;
    const level = calculateCampaignDifficulty(
      monthNum,
      isBonus ? selectedIdx - progress.regular.length : selectedIdx,
      isBonus ? progress.bonus.length : progress.regular.length,
      isBonus,
    );
    let lockReason = '';
    if (timeLocked) lockReason = t('Releases {date}.', { date: formatDate(selected.day) });
    else if (bonusLocked && MONTH_BUILD) lockReason = t('Bonus song. Earn {need} platinum medals in this chapter to open the bonus songs (you have {have}), or unlock it now.', { need: meta.platNeeded, have: progress.platinums });
    else if (bonusLocked) lockReason = `Bonus stages open at ${meta.platNeeded} platinum medals in this chapter (you have ${progress.platinums}).`;
    else if (progLocked) lockReason = t('Clear the previous track to continue the story.');
    else if (cardLocked) lockReason = 'Replaying a cleared track needs its card. Find it in packs or the vault.';
    const bombshell = bombshellArtFor(selected);
    return {
      isBonus, cleared, ownsCard, level, lockReason, bonusLocked,
      bombshell,
      bombshellUnlocked: !!bombshell && getMedalForSong(selected.id) === 'PLATINUM',
      locked: timeLocked || bonusLocked || progLocked || cardLocked,
      modifier: getModifierForSong(selected),
      medal: getMedalForSong(selected.id),
      score: getHighScore(selected.id),
      relaxedBest: MONTH_BUILD ? bestFor('relaxed', selected.id)?.score ?? 0 : 0,
      prophecy: claimedRewards[selected.id]?.includes('prophecy') || localStorage.getItem(`reward_tier_${selected.id}`) === 'prophecy',
    };
  }, [songs, progress, selected, selectedIdx, collection, monthNum, meta, claimedRewards, stageOpen]);

  const handlePlay = useCallback((deluxe = false) => {
    if (MONTH_BUILD && selectedIdx === TUTORIAL_IDX) {
      stopPreview();
      audioManager.playSfx('tap_nav', 0.4);
      setLocation(prepareTutorialRun(monthNum));
      return;
    }
    if (!selected || !status || status.locked) return;
    stopPreview();
    audioManager.playSfx('tap_nav', 0.4);
    if (MONTH_BUILD) {
      const run = prepareMonthRun(selected, { month: monthNum, level: status.level, idx: selectedIdx, cleared: status.cleared, deluxe, mode: runMode, source: 'chapter' });
      // The first run of an act's opening track plays that act's scene first.
      setLocation(progress ? routeThroughStory(selected, run, progress.regular, deluxe) : run);
      return;
    }
    sessionStorage.setItem('campaign_last_song_id', selected.id);
    sessionStorage.setItem(`game_origin_${selected.id}`, `chapter/${monthNum}`);
    sessionStorage.setItem(`diff_override_${selected.id}`, String(status.level));
    if (equippedCardId === selected.id && status.modifier !== 'none') {
      sessionStorage.setItem(`active_modifier_type_${selected.id}`, status.modifier);
    } else {
      sessionStorage.removeItem(`active_modifier_type_${selected.id}`);
    }
    setLocation(`/play/${selected.id}`);
  }, [selected, status, selectedIdx, stopPreview, monthNum, equippedCardId, setLocation, progress, runMode]);

  const unlockByAd = async () => {
    if (!selected || unlocking) return;
    stopPreview();
    setUnlocking(true);
    try {
      await unlockSongWithAd(selected.id);
    } finally {
      setUnlocking(false);
    }
  };

  const buyBundle = async () => {
    if (unlocking) return;
    stopPreview();
    setUnlocking(true);
    try {
      await buyBonusBundle();
    } finally {
      setUnlocking(false);
    }
  };

  const select = useCallback((idx: number, scroll = false) => {
    setSelectedIdx(idx);
    setActOpen({});
    stopPreview();
    sfx(0.15);
    if (scroll) {
      requestAnimationFrame(() => document.getElementById(`beat-${idx}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
  }, [stopPreview]);

  // Keyboard and gamepad: up/down or left/right moves through the story, Enter/A/Start plays.
  const playRef = useRef(handlePlay);
  playRef.current = handlePlay;
  // An open panel (options, about, leaderboard) takes the input; Escape closes it.
  const overlayRef = useRef(false);
  overlayRef.current = panel !== null || lbOpen;
  const count = songs?.length ?? 0;
  useEffect(() => {
    if (!count) return;
    const move = (d: number) => setSelectedIdx((i) => {
      const n = Math.max(MONTH_BUILD ? TUTORIAL_IDX : 0, Math.min(count - 1, i + d));
      if (n !== i) {
        sfx(0.15);
        setActOpen({});
        requestAnimationFrame(() => document.getElementById(`beat-${n}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
      }
      return n;
    });
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (overlayRef.current) {
        if (e.key === 'Escape') { setPanel(null); setLbOpen(false); }
        return;
      }
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      // The monthly build's track grid moves a whole row on up/down.
      const row = MONTH_BUILD ? gridCols() : 1;
      if (e.key === 'ArrowUp') { e.preventDefault(); move(-row); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); move(row); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
      else if (MONTH_BUILD && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); setPanel('song'); }
      else if (MONTH_BUILD && (e.key === 'PageUp' || e.key === 'q' || e.key === 'Q')) { e.preventDefault(); goWeekRef.current(weekRef.current - 1); }
      else if (MONTH_BUILD && (e.key === 'PageDown' || e.key === 'e' || e.key === 'E')) { e.preventDefault(); goWeekRef.current(weekRef.current + 1); }
      else if (e.key === 'Enter' && !(t && t.tagName === 'BUTTON') && !(t && t.tagName === 'A')) playRef.current();
    };
    window.addEventListener('keydown', onKey);

    let raf = 0;
    const prevBtn: Record<string, boolean> = {};
    const poll = () => {
      const gp = navigator.getGamepads ? Array.from(navigator.getGamepads()).find(Boolean) : null;
      if (gp && !overlayRef.current) {
        const btn = {
          play: !!(gp.buttons[0]?.pressed || gp.buttons[9]?.pressed),
          up: !!(gp.buttons[12]?.pressed || gp.buttons[14]?.pressed || (gp.axes[1] ?? 0) < -0.5 || (gp.axes[0] ?? 0) < -0.5),
          down: !!(gp.buttons[13]?.pressed || gp.buttons[15]?.pressed || (gp.axes[1] ?? 0) > 0.5 || (gp.axes[0] ?? 0) > 0.5),
          prevWeek: !!gp.buttons[4]?.pressed,
          nextWeek: !!gp.buttons[5]?.pressed,
        };
        if (MONTH_BUILD && btn.prevWeek && !prevBtn.prevWeek) goWeekRef.current(weekRef.current - 1);
        if (MONTH_BUILD && btn.nextWeek && !prevBtn.nextWeek) goWeekRef.current(weekRef.current + 1);
        if (btn.play && !prevBtn.play) playRef.current();
        if (btn.up && !prevBtn.up) move(-1);
        if (btn.down && !prevBtn.down) move(1);
        Object.assign(prevBtn, btn);
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => {
      window.removeEventListener('keydown', onKey);
      cancelAnimationFrame(raf);
    };
  }, [count]);

  const togglePreview = () => {
    if (!selected) return;
    if (previewing) { stopPreview(); return; }
    stopPreview();
    const a = new Audio(selected.audioUrl);
    a.volume = 0.4;
    a.currentTime = selected.duration * 0.15;
    a.addEventListener('ended', () => setPreviewing(false));
    previewRef.current = a;
    a.play().catch(() => setPreviewing(false));
    setPreviewing(true);
  };

  const claimReward = async (m: 1 | 2 | 3) => {
    if (!progress) return;
    const need = MILESTONES[m - 1].need(progress.regular.length);
    const key = `campaign_claimed_${monthNum}_${m}`;
    if (progress.cleared < need || localStorage.getItem(key) === 'true') return;
    sfx(0.2);
    const category: 'taste' | 'light' | 'dark' =
      m === 1 ? 'taste' : m === 2 ? (meta.mood === 'light' ? 'light' : 'dark') : (meta.mood === 'light' ? 'dark' : 'light');
    const cards = await purchasePack(category, 'single', undefined, undefined, true);
    if (!cards || !cards.length) return;
    localStorage.setItem(key, 'true');
    useVaultStore.getState().syncMilestoneClaim(monthNum, m);
    setClaimed((c) => ({ ...c, [m]: true }));
    useVaultStore.getState().addToCollection(cards);
    const config = PACK_CONFIGS[category];
    useVaultStore.getState().startReveal(cards, {
      category,
      size: 'single',
      label: `MILESTONE REWARD: ${config.label}`,
      icon: config.icon,
      accent: config.accent,
      gradient: config.gradient,
      price: 'REWARD',
      cardCount: cards.length,
      revealType: 'cinematic' as const,
      redirectPath: `/chapter/${monthNum}`,
      showRipAnother: false,
    });
    setLocation('/vault/reveal');
  };

  // The monthly build shows one week of tracks at a time so the art can be big;
  // the bonus songs get a page of their own.
  const weeks = useMemo<WeekPage[]>(() => (MONTH_BUILD && progress ? weekPages(progress.regular, progress.bonus, monthNum === GREATEST_HITS_MONTH) : []), [progress, monthNum]);
  const weekIdx = Math.max(0, weeks.findIndex((w) => selectedIdx >= w.start && selectedIdx < w.end));
  const prevWeek = useRef(weekIdx);
  const [weekAnim, setWeekAnim] = useState<{ from: number; dir: 1 | -1 } | null>(null);
  // The direction outlives the animation: clearing it would swap the new
  // covers' animation-name and restart their deal-in halfway through.
  const [weekDir, setWeekDir] = useState<1 | -1 | undefined>(undefined);
  // Layout effect, so the outgoing week is on screen in the same frame the
  // new one first paints (a plain effect left one frame with neither).
  useLayoutEffect(() => {
    if (prevWeek.current === weekIdx) return;
    const dir = weekIdx > prevWeek.current ? 1 : -1;
    setWeekAnim({ from: prevWeek.current, dir });
    setWeekDir(dir);
    prevWeek.current = weekIdx;
    // Outgoing covers: 300ms + up to 7 × 20ms stagger.
    const t = window.setTimeout(() => setWeekAnim(null), 480);
    return () => window.clearTimeout(t);
  }, [weekIdx]);
  // The blurred backdrop cross-fades: the last cover stays underneath while
  // the new one fades in, instead of the panel blinking dark in between.
  const coverNow = songs?.[selectedIdx]?.coverArt;
  const [backdrops, setBackdrops] = useState<{ cur?: string; prev?: string }>({});
  useLayoutEffect(() => {
    setBackdrops((b) => (b.cur === coverNow ? b : { cur: coverNow, prev: b.cur }));
  }, [coverNow]);
  // Warm the neighbouring weeks' covers so they don't pop in mid-slide.
  useEffect(() => {
    if (!songs) return;
    for (const w of [weeks[weekIdx - 1], weeks[weekIdx + 1]]) {
      if (!w) continue;
      for (const s of songs.slice(w.start, w.end)) {
        if (s.coverArt) { const img = new Image(); img.decoding = 'async'; img.src = s.coverArt; }
      }
    }
  }, [weeks, weekIdx, songs]);
  const goWeek = useCallback((w: number) => {
    const page = weeks[w];
    if (!page || w === weekIdx || !songs) return;
    // Land on the first playable track of that week, else its first track.
    let idx = page.start;
    for (let i = page.start; i < page.end; i++) {
      if (!hasClearedSong(songs[i]) && stageOpen(i) && !timeLockedSong(songs[i])) { idx = i; break; }
    }
    select(idx);
  }, [weeks, weekIdx, songs, stageOpen, select]);
  const goWeekRef = useRef(goWeek);
  goWeekRef.current = goWeek;
  const weekRef = useRef(weekIdx);
  weekRef.current = weekIdx;

  const chStyle = { ['--ch' as string]: meta.dc };

  if (!songs || !progress) {
    return <div className="cs-page" style={chStyle}><div className="cs-empty">{t('Loading chapter…')}</div></div>;
  }

  const prologueSong = story ? songs.find((s) => s.day === story.prologue.day) : undefined;
  const pct = progress.regular.length ? Math.round((progress.cleared / progress.regular.length) * 100) : 0;
  const stateOf = (s: GameSong, i: number) =>
    hasClearedSong(s) ? 'cleared' : stageOpen(i) && !timeLockedSong(s) ? 'open' : 'locked';

  if (MONTH_BUILD) {
    const endings = endingStates(songs, progress);
    const leaderboard = (lbKind === 'in_game' || lbKind === 'native_popup') && (
      <button type="button" className="btn-3d mb-lb-btn" data-size="sm" data-tone="quiet" onClick={openLeaderboard}>
        <Trophy size={14} /> {t('Leaderboard')}
      </button>
    );
    const group = groups.find((g) => selectedIdx >= g.startIdx && selectedIdx < g.startIdx + g.songs.length);
    const tr = selected ? getTrackStory(selected.day) : undefined;
    const bonusGated = !progress.bonusUnlocked && progress.bonus.some((b) => !isBonusSongBought(b.id));
    const tutorialDone = isTutorialDone();
    return (
      <div className="mb-page ca-root" style={chStyle}>
        <StageWipe />
        <header className="mb-head ca-hero">
          <ArcadeBackdrop />
          <div className="mb-title">
            <div className="ca-hud">
              <span className="ca-chip" data-tone="hot">{chapterLabel(meta.month)}</span>
              <span className="ca-chip">{meta.sub}</span>
            </div>
            <SlamTitle text={meta.name} className="ca-title--ch" delay={250} />
          </div>
          <div className="mb-progress">
            <div className="cs-stats ca-stats">
              <span><b>{progress.cleared}/{progress.regular.length}</b> {t('cleared')}</span>
              {progress.bonus.length > 0 && <span><b>✦ {progress.platinums}/{meta.platNeeded}</b> {t('platinum for bonus')}</span>}
              <span><b>{t(meta.diff.toLowerCase())}</b></span>
            </div>
            <div className="cs-bar" aria-label={t('{pct}% cleared', { pct })}><span style={{ width: `${pct}%` }} /></div>
          </div>
          <div className="mb-head-actions">
            {bonusGated && canBuyBundle() && (
              <button type="button" className="btn-3d" data-size="sm" data-tone="gold" disabled={unlocking} onClick={buyBundle}>
                <Gift size={14} /> {t('Unlock {n} bonus songs', { n: progress.bonus.length })}{bundlePrice ? ` · ${bundlePrice}` : ''}
              </button>
            )}
            {leaderboard}
            {endings.find((e) => e.id === 'true')?.earned && (
              <button type="button" className="btn-3d" data-size="sm" data-tone="gold" onClick={() => { sfx(); setLocation('/listen'); }}>
                <Headphones size={14} /> {t('Listen')}
              </button>
            )}
            {ALBUM_ON && (
              <button type="button" className="btn-3d" data-size="sm" data-tone={packCount ? 'gold' : 'quiet'} onClick={() => { sfx(); setPanel(packCount ? 'packs' : 'album'); }}>
                <Layers size={14} /> {packCount ? (packCount > 1 ? t('Open packs ({n})', { n: packCount }) : t('Open pack')) : t('Album')}
              </button>
            )}
            {story && (
              <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={() => { sfx(); setPanel('story'); }}>
                <BookOpen size={14} /> {t('Story')}
              </button>
            )}
            {/* Beat Runner stays a secret until the first warp note is caught. */}
            {PLAYGAMA_MONTH > 0 && hasWarpWhistle() && (
              <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={() => { sfx(); setLocation(runnerMapPath()); }}>
                <Footprints size={14} /> Beat Runner
              </button>
            )}
            <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={() => { sfx(); setPanel('endings'); }}>
              <Flag size={14} /> {t('Endings')}{endings.some((e) => e.earned && !e.seen) && <span className="mb-ending-dot" aria-label={t('New ending')} />}
            </button>
            <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={() => { sfx(); setPanel('share'); }}>
              <Share2 size={14} /> {t('Share')}
            </button>
            <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={() => { sfx(); setPanel('options'); }}>
              <Settings size={14} /> {t('Options')}
            </button>
            <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={() => { sfx(); setPanel('about'); }}>
              <Info size={14} /> {t('Who is th3scr1b3?')}
            </button>
          </div>
        </header>

        <div className="mb-main">
          <section className="mb-week" aria-label={t('Tracks by week')}>
            {backdrops.prev && (
              <div key={`bg-${backdrops.prev}`} className="mb-week-backdrop" data-under aria-hidden="true"
                style={{ backgroundImage: `url("${backdrops.prev}")` }} />
            )}
            {backdrops.cur && (
              <div key={`bg-${backdrops.cur}`} className="mb-week-backdrop" aria-hidden="true"
                style={{ backgroundImage: `url("${backdrops.cur}")` }} />
            )}
            <nav className="mb-week-nav" aria-label={t('Weeks')}>
              <button type="button" className="mb-week-arrow" aria-label={t('Previous week')} disabled={weekIdx === 0}
                onClick={() => goWeek(weekIdx - 1)}><ChevronLeft size={18} /></button>
              <div className="mb-week-tabs" role="tablist">
                {weeks.map((w, i) => {
                  const done = songs.slice(w.start, w.end).filter((s) => hasClearedSong(s)).length;
                  return (
                    <button key={w.label} type="button" role="tab" className="mb-week-tab" aria-selected={i === weekIdx}
                      data-bonus={w.bonus || undefined} data-done={done === w.end - w.start || undefined}
                      onClick={() => goWeek(i)}>
                      <b>{w.tab}</b>
                      <small>{done}/{w.end - w.start}</small>
                    </button>
                  );
                })}
              </div>
              <button type="button" className="mb-week-arrow" aria-label={t('Next week')} disabled={weekIdx === weeks.length - 1}
                onClick={() => goWeek(weekIdx + 1)}><ChevronRight size={18} /></button>
            </nav>
            {weeks[weekIdx] && (
              <div className="mb-week-title">
                <span className="ca-chip" data-tone="hot">{weeks[weekIdx].label}</span>
                {!weeks[weekIdx].bonus && (
                  <span className="cs-muted">
                    {formatDate(songs[weeks[weekIdx].start].day)} – {formatDate(songs[weeks[weekIdx].end - 1].day)}
                  </span>
                )}
                <span className="mb-week-keys cs-muted">{t('Q / E to switch weeks')}</span>
              </div>
            )}
            <div className="mb-week-stage" data-dir={weekDir}>
              {weekAnim && weeks[weekAnim.from] && (
                <ol className="mb-tracks" data-leaving aria-hidden="true" key={`out-${weekAnim.from}`}
                  data-count={weeks[weekAnim.from].end - weeks[weekAnim.from].start + (weekAnim.from === 0 ? 1 : 0)}>
                  {weekAnim.from === 0 && (
                    <li style={{ ['--i' as string]: 0 }}><span className="mb-tile mb-tile--tutorial" data-state="open" /></li>
                  )}
                  {songs.slice(weeks[weekAnim.from].start, weeks[weekAnim.from].end).map((s, k) => {
                    const idx = weeks[weekAnim.from].start + k;
                    return (
                      <li key={s.id} style={{ ['--i' as string]: k + (weekAnim.from === 0 ? 1 : 0) }}>
                        <span className="mb-tile" data-state={stateOf(s, idx)}>
                          {s.coverArt && <img src={s.coverArt} alt="" onError={hideBroken} />}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
              {weeks[weekIdx] && (
                <ol className="mb-tracks" aria-label={weeks[weekIdx].label} key={`in-${weekIdx}`} data-entering={weekAnim ? '' : undefined}
                  data-count={weeks[weekIdx].end - weeks[weekIdx].start + (weekIdx === 0 ? 1 : 0)}>
                  {/* Week 1 opens on the tutorial node, before track 1. */}
                  {weekIdx === 0 && (
                    <li id={`beat-${TUTORIAL_IDX}`} style={{ ['--i' as string]: 0 }}>
                      <button
                        type="button"
                        className="mb-tile mb-tile--tutorial"
                        data-state={tutorialDone ? 'cleared' : 'open'}
                        data-selected={selectedIdx === TUTORIAL_IDX}
                        aria-label={t(tutorialDone ? 'Practice, optional, done' : 'Practice, optional, open')}
                        aria-pressed={selectedIdx === TUTORIAL_IDX}
                        onClick={() => select(TUTORIAL_IDX)}
                        onDoubleClick={() => { if (selectedIdx === TUTORIAL_IDX) handlePlay(); }}
                      >
                        <span className="mb-tile-ico"><Cpu size={34} /></span>
                        {selectedIdx === TUTORIAL_IDX && <span className="ca-cursor mb-tile-cursor" aria-hidden="true">▶</span>}
                        <span className="mb-tile-n">0</span>
                        <span className="mb-tile-title">{t('Practice')}</span>
                        {tutorialDone && <span className="mb-tile-medal" style={{ background: '#39ff14' }} title={t('Done')} />}
                      </button>
                    </li>
                  )}
                  {songs.slice(weeks[weekIdx].start, weeks[weekIdx].end).map((s, k) => {
                    const idx = weeks[weekIdx].start + k;
                    const state = stateOf(s, idx);
                    const medal = getMedalForSong(s.id);
                    const isBonus = idx >= progress.regular.length;
                    return (
                      <li key={s.id} id={`beat-${idx}`} style={{ ['--i' as string]: k + (weekIdx === 0 ? 1 : 0) }}>
                        <button
                          type="button"
                          className="mb-tile"
                          data-state={state}
                          data-selected={idx === selectedIdx}
                          data-bonus={isBonus || undefined}
                          aria-label={`${s.title}, ${isBonus ? t('bonus') : t('track {n}', { n: idx + 1 })}, ${t(state)}`}
                          aria-pressed={idx === selectedIdx}
                          onClick={() => select(idx)}
                          onDoubleClick={() => { if (idx === selectedIdx) handlePlay(); }}
                        >
                          {s.coverArt && <img src={s.coverArt} alt="" onError={hideBroken} />}
                          {idx === selectedIdx && <span className="ca-cursor mb-tile-cursor" aria-hidden="true">▶</span>}
                          <span className="mb-tile-n">{isBonus ? '★' : idx + 1}</span>
                          <span className="mb-tile-title">{s.title}</span>
                          {state === 'locked' && <span className="mb-tile-ico"><Lock size={18} /></span>}
                          {state === 'cleared' && (
                            <span className="mb-tile-medal" style={{ background: MEDAL_COLOR[medal] ?? '#39ff14' }} title={medal} />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </section>

          {selectedIdx === TUTORIAL_IDX && (
            <section key={PG_TUTORIAL_ID} className="mb-detail ca-panel" aria-label={t('Tutorial')}>
              <div className="mb-detail-top">
                <span className="mb-cover mb-cover--tutorial" aria-hidden="true"><Cpu size={56} /></span>
                <div className="mb-detail-name">
                  <div className="cs-eyebrow">{t('Optional practice')} · {t(tutorialDone ? 'done' : 'any time')}</div>
                  <h2 className="cs-display">{t('Practice')}</h2>
                  <p className="cs-hook mb-hook">
                    {t('Every note type (taps, holds, swipes and slides) over a little computer music. The songs teach the basics as you play, so this is extra.')}
                  </p>
                </div>
              </div>
              <div className="mb-note">
                <span className="cs-muted">{t('No score and no medal here. Miss three notes and it rewinds so you can try again.')}</span>
              </div>
              <div className="mb-actions">
                <button type="button" className="btn-3d mb-play" onClick={() => handlePlay()} aria-label={t('Play the practice run')}>
                  <Play size={16} fill="currentColor" />
                  {t(tutorialDone ? 'Replay' : 'Play')}
                </button>
              </div>
            </section>
          )}
          {selected && status && (
            <section key={selected.id} className="mb-detail ca-panel" aria-label={t('Selected track')}>
              <div className="mb-detail-top">
                <button type="button" className="mb-cover-btn" onClick={() => { sfx(); setPanel('song'); }} aria-label={t('Open {title}', { title: selected.title })}>
                  {selected.coverArt ? <img className="mb-cover" src={selected.coverArt} alt="" onError={hideBroken} /> : <span className="mb-cover" />}
                </button>
                <div className="mb-detail-name">
                  <div className="cs-eyebrow">
                    {status.isBonus ? t('Bonus') : t('Track {n}/{total}', { n: selectedIdx + 1, total: progress.regular.length })}
                    {group?.act?.act && <> · {t('Act {n}', { n: group.act.act })} · {group.act.word}</>}
                    {' · '}{t('day {n}', { n: selected.day })}
                  </div>
                  <h2 className="cs-display">{selected.title}</h2>
                  {tr && (
                    <p className="cs-hook mb-hook">
                      {tr.hasLyrics ? <>“<Highlighted line={tr.hook} words={[...tr.words, ...(story?.words ?? [])]} />”</> : tr.hook}
                    </p>
                  )}
                </div>
              </div>
              <div className="cs-detail-grid">
                {runMode === 'intro'
                  ? <div><small>{t('First run')}</small><b>{t('Lv {n}', { n: levelForMode('intro', status.level) })}</b></div>
                  : (
                    <div className="mb-mode">
                      <small>{t('Mode · lv {n}', { n: levelForMode(runMode, status.level) })}</small>
                      <span className="mb-mode-switch" role="radiogroup" aria-label={t('Mode')}>
                        {(['relaxed', 'standard'] as const).map((m) => (
                          <button key={m} type="button" role="radio" aria-checked={runMode === m} data-on={runMode === m || undefined}
                            onClick={() => pickMode(m)}
                            title={t(m === 'relaxed' ? 'Easier chart, wider timing, no fail. No medals or leaderboard.' : 'The full chart. Medals and leaderboard.')}>
                            {t(MODE_LABEL[m])}
                          </button>
                        ))}
                      </span>
                    </div>
                  )}
                <div>
                  <small>{t(!status.score && status.relaxedBest ? 'Best · relaxed' : 'Best')}</small>
                  <b>{status.score ? status.score.toLocaleString() : status.relaxedBest ? status.relaxedBest.toLocaleString() : '—'}</b>
                </div>
                <div><small>{t('Medal')}</small><b style={{ color: MEDAL_COLOR[status.medal] ?? undefined }}>{status.medal && status.medal !== 'NONE' ? t(status.medal.toLowerCase()) : '—'}</b></div>
              </div>
              <div className="mb-note">
                {status.lockReason
                  ? <span className="cs-lock-note">{status.lockReason}</span>
                  : runMode === 'intro'
                    ? <span className="cs-muted mb-mode-note">{t('First song: gentle chart, wider timing, no fail, control tips.')}</span>
                  : runMode === 'relaxed'
                    ? <span className="cs-muted mb-mode-note">{t('Relaxed: easier chart, no fail. Medals and the leaderboard need Standard.')}</span>
                  : status.bombshell
                    ? <span className="cs-muted">{t(status.bombshellUnlocked ? 'Prestige Art unlocked. It plays behind this track.' : 'Get a platinum medal to unlock this track’s Prestige Art.')}</span>
                    : null}
              </div>
              <div className="mb-actions">
                {status.bonusLocked && canUnlockWithAd() && (
                  <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" disabled={unlocking} onClick={unlockByAd}>
                    <Film size={14} /> {t('Watch ad')}
                  </button>
                )}
                {status.bonusLocked && bonusGated && canBuyBundle() && (
                  <button type="button" className="btn-3d" data-size="sm" data-tone="gold" disabled={unlocking} onClick={buyBundle}>
                    {t('All 5 bonus')}{bundlePrice ? ` · ${bundlePrice}` : ''}
                  </button>
                )}
                <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={() => { sfx(); setPanel('song'); }}>
                  <Info size={14} /><span className="mb-btn-label"> {t('Song page')}</span>
                </button>
                {!status.bonusLocked && (
                  <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={togglePreview} aria-label={t(previewing ? 'Stop preview' : 'Preview')}>
                    {previewing ? <Pause size={14} /> : <Play size={14} />}<span className="mb-btn-label"> {t(previewing ? 'Stop' : 'Preview')}</span>
                  </button>
                )}
                {runMode !== 'intro' && !status.locked && (
                  <button type="button" className="btn-3d mb-mode-btn" data-size="sm" data-tone="quiet"
                    onClick={() => pickMode(runMode === 'relaxed' ? 'standard' : 'relaxed')}
                    aria-label={t('Mode: {mode}. Switch to {other}', { mode: t(MODE_LABEL[runMode]), other: t(runMode === 'relaxed' ? 'Standard' : 'Relaxed') })}>
                    {t(MODE_LABEL[runMode])}
                  </button>
                )}
                {status.cleared && !status.locked && (
                  <button type="button" className="btn-3d mb-deluxe" data-size="sm" data-tone="gold" onClick={() => handlePlay(true)}
                    title={t('Chart Master Deluxe: denser, harder chart with every note type')}>
                    <Sparkles size={14} /> {t('Deluxe')}
                  </button>
                )}
                <button type="button" className="btn-3d mb-play" disabled={status.locked} onClick={() => handlePlay()} aria-label={status.locked ? t('Locked: {reason}', { reason: status.lockReason }) : t('Play {title}', { title: selected.title })}>
                  {status.locked ? <Lock size={16} /> : <Play size={16} fill="currentColor" />}
                  {t(status.locked ? 'Locked' : status.cleared ? 'Replay' : 'Play')}
                </button>
              </div>
            </section>
          )}
        </div>

        {panel === 'song' && selected && status && (
          <MonthSong
            song={selected}
            idx={selectedIdx}
            regularCount={progress.regular.length}
            act={group?.act}
            track={tr}
            words={[...(tr?.words ?? []), ...(story?.words ?? [])]}
            status={status}
            previewing={previewing}
            hasPrev={selectedIdx > 0}
            hasNext={selectedIdx < songs.length - 1}
            onPrev={() => select(selectedIdx - 1)}
            onNext={() => select(selectedIdx + 1)}
            onPreview={togglePreview}
            onPlay={(deluxe) => handlePlay(deluxe)}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === 'album' && (
          <MonthAlbum
            songs={songs}
            from="chapter"
            onClose={() => setPanel(null)}
            onPlay={(id) => { setPanel(null); const i = songs.findIndex((x) => x.id === id); if (i >= 0) select(i); }}
          />
        )}
        {panel === 'packs' && (
          <PackReveal songs={songs} regularCount={progress.regular.length} from="chapter" onClose={() => setPanel(null)} onAlbum={() => setPanel('album')} />
        )}
        {panel === 'options' && <MonthOptions onClose={() => setPanel(null)} />}
        {panel === 'share' && (() => {
          const summary = monthSummary(songs, progress);
          return (
            <MonthShare
              eyebrow={t('Your month so far')}
              title={t('Share {month}', { month: meta.name.toLowerCase() })}
              text={progressText(summary)}
              copyLabel={t('Copy my month')}
              fileName={shareFileName('progress')}
              draw={() => drawProgressCard(summary)}
              trophies={achievementStates(songs, progress)}
              onClose={() => setPanel(null)}
            />
          );
        })()}
        {panel === 'endings' && (
          <MonthEndings
            endings={endings}
            onWatch={(e) => { sfx(); setLocation(`/ending/${e.id}`); }}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === 'story' && story && (
          <MonthStoryPanel
            story={story}
            songs={songs}
            groups={groups}
            selectedIdx={selectedIdx}
            stateOf={stateOf}
            reached={(g) => stageOpen(g.startIdx) || hasClearedSong(songs[g.startIdx])}
            epilogueOpen={!!endings.find((e) => e.id === 'epilogue')?.earned}
            onSelect={(i) => { setPanel(null); select(i); }}
            onWatch={(path) => { sfx(); setLocation(path); }}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === 'about' && (
          <MonthAbout
            onClose={() => setPanel(null)}
            onBuyBundle={bonusGated ? () => { setPanel(null); void buyBundle(); } : undefined}
          />
        )}

        {lbOpen && (
          <div className="mb-lb" role="dialog" aria-modal="true" aria-label={t('{month} leaderboard', { month: meta.name })} onClick={() => setLbOpen(false)}>
            <div className="mb-lb-card" onClick={(e) => e.stopPropagation()}>
              <div className="mb-lb-head">
                <div>
                  <div className="cs-eyebrow">{t('Total of your best scores')}</div>
                  <h2 className="cs-display">{t('{month} leaderboard', { month: meta.name })}</h2>
                </div>
                <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={() => setLbOpen(false)} aria-label={t('Close leaderboard')}><X size={16} /></button>
              </div>
              {lbRows === null ? <div className="cs-muted">{t('Loading…')}</div>
                : lbRows.length === 0 ? <div className="cs-muted">{t('No scores yet. Clear a track to post yours.')}</div>
                : (
                  <ol className="mb-lb-rows">
                    {lbRows.slice(0, 10).map((r) => (
                      <li key={r.id ?? r.rank}>
                        <span className="mb-lb-rank">{r.rank}</span>
                        {r.photo ? <img src={r.photo} alt="" onError={hideBroken} /> : <span className="mb-lb-ph" />}
                        <span className="mb-lb-name">{r.name || t('Player')}</span>
                        <b>{Number(r.score).toLocaleString()}</b>
                      </li>
                    ))}
                  </ol>
                )}
              <div className="cs-muted" style={{ fontSize: 12 }}>{t('Your total: {n}', { n: monthTotal(songs).toLocaleString() })}</div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="cs-page" style={chStyle}>
      {!MONTH_BUILD && <nav className="cs-topbar" aria-label="Chapter navigation">
        <Link href="/campaign" className="cs-chip-btn" onClick={() => sfx()}>
          <ArrowLeft size={16} /> Campaign
        </Link>
        <div className="cs-topbar-nav">
          <Link href={prev ? `/chapter/${prev.month}` : '/campaign'} className="cs-chip-btn" aria-disabled={!prev} aria-label="Previous chapter" onClick={() => sfx()}>
            <ChevronLeft size={18} />
          </Link>
          <span className="cs-eyebrow">{pad(meta.month)} / 12</span>
          <Link href={next ? `/chapter/${next.month}` : '/campaign'} className="cs-chip-btn" aria-disabled={!next} aria-label="Next chapter" onClick={() => sfx()}>
            <ChevronRight size={18} />
          </Link>
        </div>
      </nav>}

      <header className="cs-hero">
        <div className="cs-hero-art" aria-hidden="true">
          {songs.filter((s) => s.coverArt).slice(0, 6).map((s) => <img key={s.id} src={s.coverArt!} alt="" loading="lazy" onError={hideBroken} />)}
        </div>
        <div className="cs-eyebrow" style={{ color: meta.dc }}>Chapter {pad(meta.month)} · {meta.sub}</div>
        <h1 className="cs-display">{meta.name}</h1>
        {story && (
          <div>
            {story.prologue.lyric
              ? <p className="cs-quote">“<Highlighted line={story.prologue.line} words={story.words} />”</p>
              : <p className="cs-quote" data-plain="true">{story.prologue.line}</p>}
            {prologueSong && story.prologue.lyric && <div className="cs-cite">— {prologueSong.title}, day {prologueSong.day}</div>}
          </div>
        )}
        {story && <WordChips words={story.words} />}
        <div className="cs-stats">
          <span><b>{progress.cleared}/{progress.regular.length}</b> cleared</span>
          <span><b>✦ {progress.platinums}/{meta.platNeeded}</b> platinum for bonus</span>
          <span><b>{meta.diff.toLowerCase()}</b> difficulty</span>
        </div>
        <div className="cs-bar" aria-label={`${pct}% cleared`}><span style={{ width: `${pct}%` }} /></div>
        {!MONTH_BUILD && <div className="cs-milestones">
          {MILESTONES.map(({ n, label, need }) => {
            const goal = need(progress.regular.length);
            const state = claimed[n] ? 'claimed' : progress.cleared >= goal ? 'ready' : 'pending';
            return (
              <button
                key={n}
                type="button"
                className="cs-ms"
                data-state={state}
                disabled={state !== 'ready'}
                onClick={() => claimReward(n)}
              >
                <b>{state === 'claimed' ? <CheckCircle2 size={16} /> : <Gift size={16} />}</b>
                <span>{label}</span>
                <span>{state === 'claimed' ? 'Claimed' : state === 'ready' ? 'Claim reward' : `${Math.min(progress.cleared, goal)}/${goal}`}</span>
              </button>
            );
          })}
        </div>}
      </header>

      <MoodArc songs={songs} groups={groups} selectedIdx={selectedIdx} stateOf={stateOf} onSelect={(i) => select(i, true)} />

      {groups.map((g) => {
        const holdsSelected = selectedIdx >= g.startIdx && selectedIdx < g.startIdx + g.songs.length;
        const open = actOpen[g.key] ?? holdsSelected;
        const done = g.songs.filter(hasClearedSong).length;
        return (
        <section key={g.key} className="cs-act" data-open={open} aria-labelledby={`act-${g.key}`}>
          <div className="cs-act-head">
            <div className="cs-eyebrow">
              {g.label}
              {g.act && <> · {MOOD_LABEL[g.act.mood] ?? g.act.mood}</>}
              {g.bonus && <> · Bonus stages</>}
            </div>
            <h2 id={`act-${g.key}`} className="cs-display">{g.act ? g.act.word : g.bonus ? 'Afterword' : 'The tracks'}</h2>
            {g.act && g.act.themes.length > 0 && <div className="cs-muted" style={{ fontSize: 14 }}>{g.act.themes.join(' · ')}</div>}
            {g.act && <ActStory act={g.act} songs={songs} story={story} onPick={(i) => select(i, true)} />}
            <button
              type="button"
              className="cs-act-toggle"
              aria-expanded={open}
              aria-controls={`act-body-${g.key}`}
              onClick={() => { sfx(0.1); setActOpen((o) => ({ ...o, [g.key]: !open })); }}
            >
              <span>{done}/{g.songs.length} cleared</span>
              <span>{open ? 'Hide tracks' : `Show ${g.songs.length} tracks`} <ChevronDown size={14} /></span>
            </button>
          </div>
          {open && (
          <div className="cs-act-body" id={`act-body-${g.key}`}>
          {g.bonus && !progress.bonusUnlocked && (
            <div className="cs-act-gate"><Lock size={16} /> Earn {meta.platNeeded} platinum medals in this chapter to open the epilogue ({progress.platinums} so far).</div>
          )}
          {MONTH_BUILD && g.bonus && !progress.bonusUnlocked && canBuyBundle() && g.songs.some((b) => !isBonusSongBought(b.id)) && (
            <button type="button" className="btn-3d" data-size="sm" data-tone="gold" disabled={unlocking} onClick={buyBundle} style={{ margin: '0 0 12px' }}>
              Unlock all {g.songs.length} bonus songs{bundlePrice ? ` · ${bundlePrice}` : ''}
            </button>
          )}
          <ol className="cs-beats">
            {g.songs.map((s, j) => {
              const idx = g.startIdx + j;
              const tr = getTrackStory(s.day);
              const state = stateOf(s, idx);
              const isSel = idx === selectedIdx;
              const medal = getMedalForSong(s.id);
              return (
                <li key={s.id} id={`beat-${idx}`} className="cs-beat" data-state={state} data-selected={isSel}>
                  <button type="button" className="cs-beat-main" aria-expanded={isSel} onClick={() => select(idx)}>
                    <span className="cs-beat-cover">
                      {s.coverArt && <img src={s.coverArt} alt="" loading="lazy" onError={hideBroken} />}
                      <span className="cs-beat-day">{s.day}</span>
                    </span>
                    <span className="cs-beat-body">
                      <span className="cs-beat-title">{s.title}</span>
                      {tr && (
                        <span className="cs-hook">
                          {tr.hasLyrics ? <>“<Highlighted line={tr.hook} words={[...tr.words, ...(story?.words ?? [])]} />”</> : tr.hook}
                        </span>
                      )}
                    </span>
                    <span className="cs-beat-status">
                      {state === 'locked' ? <Lock size={14} /> : state === 'cleared'
                        ? <span className="cs-medal" style={{ color: MEDAL_COLOR[medal] ?? '#39ff14' }}>{medal && medal !== 'NONE' ? medal : <CheckCircle2 size={14} />}</span>
                        : <span className="cs-medal" style={{ color: meta.dc }}>NEXT</span>}
                    </span>
                  </button>
                  {isSel && status && (
                    <div className="cs-beat-detail">
                      {tr && tr.words.length > 0 && <WordChips words={tr.words} small />}
                      <div className="cs-detail-grid">
                        <div><small>Level · {levelToTier(status.level).toLowerCase()}</small><b>{status.level}</b></div>
                        <div><small>Best</small><b>{status.score ? status.score.toLocaleString() : '—'}</b></div>
                        <div><small>Medal</small><b style={{ color: MEDAL_COLOR[status.medal] ?? undefined }}>{status.medal && status.medal !== 'NONE' ? status.medal.toLowerCase() : '—'}{status.prophecy ? ' 👑' : ''}</b></div>
                      </div>
                      {s.description && tr?.hasLyrics && <p className="cs-hook">{s.description}</p>}
                      {status.lockReason && <div className="cs-lock-note">{status.lockReason}</div>}
                      {MONTH_BUILD && status.bonusLocked && (canUnlockWithAd() || canBuyBundle()) && (
                        <div className="cs-detail-actions">
                          {canUnlockWithAd() && (
                            <button type="button" className="btn-3d" data-size="sm" disabled={unlocking} onClick={unlockByAd}>
                              <Film size={14} /> Watch an ad to unlock
                            </button>
                          )}
                          {canBuyBundle() && (
                            <button type="button" className="btn-3d" data-size="sm" data-tone="gold" disabled={unlocking} onClick={buyBundle}>
                              Unlock all bonus songs{bundlePrice ? ` · ${bundlePrice}` : ''}
                            </button>
                          )}
                        </div>
                      )}
                      {status.bombshell && !status.locked && (
                        <div className="cs-muted" style={{ fontSize: 13 }}>
                          {status.bombshellUnlocked
                            ? 'Prestige Art unlocked. It plays behind this track.'
                            : 'Get a platinum medal on this track to unlock its Prestige Art.'}
                        </div>
                      )}
                      {!status.locked && status.ownsCard && status.modifier !== 'none' && (
                        <div className="cs-mod">
                          <span>Card modifier · {status.modifier.replace('_', ' ')}</span>
                          <button
                            type="button"
                            className="btn-3d"
                            data-size="sm"
                            data-tone={equippedCardId === s.id ? 'gold' : 'quiet'}
                            onClick={() => { sfx(0.08); setEquippedCardId(equippedCardId === s.id ? null : s.id); }}
                          >
                            {equippedCardId === s.id ? 'Equipped' : 'Equip'}
                          </button>
                        </div>
                      )}
                      <div className="cs-detail-actions">
                        <button type="button" className="btn-3d" data-size="sm" data-tone="quiet" onClick={togglePreview}>
                          {previewing ? <Pause size={14} /> : <Play size={14} />} {previewing ? 'Stop preview' : 'Preview'}
                        </button>
                        {state !== 'locked' && !MONTH_BUILD && (
                          <Link href={`/song/${s.id}?from=chapter/${monthNum}`} className="btn-3d" data-size="sm" data-tone="quiet">Codex</Link>
                        )}
                        {import.meta.env.DEV && (
                          <button
                            type="button"
                            className="btn-3d"
                            data-size="sm"
                            data-tone="quiet"
                            disabled={status.locked}
                            title="Export a frame-perfect run video (dev only)"
                            onClick={() => { sessionStorage.setItem(`export_video_${s.id}`, 'true'); handlePlay(); }}
                          >
                            <Film size={14} /> Export
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          </div>
          )}
        </section>
        );
      })}

      {songs.length === 0 && <div className="cs-empty">No tracks in this chapter yet.</div>}

      {selected && status && (
        <div className="cs-playbar" role="region" aria-label="Selected track">
          {selected.coverArt ? <img src={selected.coverArt} alt="" onError={hideBroken} /> : <span className="cs-pb-ph" />}
          <button type="button" className="cs-pb-text" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', color: 'inherit', cursor: 'pointer' }}
            onClick={() => document.getElementById(`beat-${selectedIdx}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>
            <small>{status.isBonus ? 'Bonus' : `Track ${selectedIdx + 1} of ${progress.regular.length}`} · Lv {status.level}</small>
            <b>{selected.title}</b>
          </button>
          <button type="button" className="btn-3d" disabled={status.locked} onClick={() => handlePlay()} aria-label={status.locked ? `Locked: ${status.lockReason}` : `Play ${selected.title}`}>
            {status.locked ? <Lock size={16} /> : <Play size={16} fill="currentColor" />}
            {status.locked ? 'Locked' : status.cleared ? 'Replay' : 'Play'}
          </button>
        </div>
      )}
    </div>
  );
}

/** An act's story in up to three beats: the line it opens on, where the mood turns, and where it lands. */
function ActStory({ act, songs, story, onPick }: {
  act: ActStoryData;
  songs: GameSong[];
  story?: MonthStory;
  onPick: (i: number) => void;
}) {
  const beats = [
    { key: 'open', label: 'Opens', beat: act.open },
    act.turn && { key: 'turn', label: act.turn.dir === 'lifts' ? 'Lifts' : 'Drops', beat: act.turn },
    act.close && { key: 'close', label: 'Lands', beat: act.close },
  ].filter(Boolean) as { key: string; label: string; beat: { day: number; line: string | null } }[];
  const words = [act.word, ...(story?.words ?? [])];
  return (
    <ol className="cs-synopsis" aria-label="Story of this act">
      {beats.map(({ key, label, beat }) => {
        const idx = songs.findIndex((s) => s.day === beat.day);
        if (idx === -1) return null;
        const song = songs[idx];
        return (
          <li key={key} data-beat={key}>
            <button type="button" onClick={() => onPick(idx)}>
              <small>{label} · day {song.day}</small>
              {beat.line ? <span>“<Highlighted line={beat.line} words={words} />”</span> : <span className="cs-muted">{song.title}</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
