import { t } from '@/i18n';
// Campaign story layer: what each month's chapter "says". The act structure
// (day ranges, moods, themes) and the lyric beats come from
// scripts/build_chapter_stories.mjs via chapter_stories.json, built from the
// official lyrics; the prologue, act names and synopses come from the
// hand-written chapter_script.json.
// Also the shared chapter rules (regular vs bonus split, clears, unlocks) so
// the campaign list and the chapter screen agree on progress.

import stories from '@/data/chapter_stories.json';
import script from '@/data/chapter_script.json';
import type { GameSong } from './api';
import { getMedalForSong, getHighScore, getChapterPlatinums } from './progress';
import { hasModeFinish } from '@/platform/playgama/runMode';
import type { ChapterMeta } from './campaign';
import { getCurrentDay, getMonthNumFromDay } from '@/utils/dayCalc';
import { GREATEST_HITS, GREATEST_HITS_DAYS } from '@/platform/playgama/monthMedia.mjs';

/** A track that marks a turn in an act; `line` is its hook when it has lyrics. */
export interface StoryBeat {
  day: number;
  line: string | null;
}

export interface ChapterAct {
  act: string;
  word: string;
  fromDay: number;
  toDay: number;
  themes: string[];
  mood: 'bright' | 'rising' | 'restless' | 'heavy' | string;
  open: StoryBeat;
  turn: (StoryBeat & { dir: 'lifts' | 'drops' }) | null;
  close: StoryBeat | null;
  /** Hand-written summary of the act, from chapter_script.json. */
  synopsis?: string;
}

export interface MonthStory {
  month: number;
  words: string[];
  themes: string[];
  prologue: { day: number; line: string; lyric: boolean };
  acts: ChapterAct[];
  epilogue: Omit<ChapterAct, 'act'> | null;
  lyricCoverage: number;
  trackCount: number;
}

export interface TrackStory {
  hook: string;
  words: string[];
  themes: string[];
  hasLyrics: boolean;
}

interface ScriptAct { word: string; synopsis: string }
interface MonthScript { prologue: string; words: string[]; acts: Record<string, ScriptAct> }
const SCRIPT = script.months as Record<string, MonthScript>;

// The beats keep their official lyric lines; the script supplies the words around them.
function withScript(m: MonthStory): MonthStory {
  const sc = SCRIPT[String(m.month)];
  if (!sc) return m;
  const rewrite = <A extends Omit<ChapterAct, 'act'>>(a: A, key: string): A => {
    const s = sc.acts[key];
    return { ...a, word: s?.word ?? a.word, synopsis: s?.synopsis };
  };
  return {
    ...m,
    words: sc.words,
    prologue: { ...m.prologue, line: sc.prologue, lyric: false },
    acts: m.acts.map((a) => rewrite(a, a.act)),
    epilogue: m.epilogue ? rewrite(m.epilogue, 'epilogue') : null,
  };
}

const MONTHS = new Map<number, MonthStory>((stories.months as unknown as MonthStory[]).map((m) => [m.month, withScript(m)]));
const TRACKS = stories.tracks as Record<string, TrackStory>;

export function getMonthStory(month: number): MonthStory | undefined {
  return MONTHS.get(month);
}

export function getTrackStory(day: number): TrackStory | undefined {
  return TRACKS[String(day)];
}

/** Last five tracks of a month are its bonus stages (when it has more than five). */
export const BONUS_COUNT = 5;

export function songsForMonth(catalog: GameSong[], month: number): GameSong[] {
  if (month === GREATEST_HITS) {
    const picks = new Set(GREATEST_HITS_DAYS);
    return catalog.filter((s) => s.day !== undefined && picks.has(s.day)).sort((a, b) => a.day - b.day);
  }
  return catalog
    .filter((s) => {
      if (s.day !== undefined) return getMonthNumFromDay(s.day) === month;
      if (!s.date) return false;
      const parts = s.date.split('-');
      return parts.length > 1 && parseInt(parts[1], 10) === month;
    })
    .sort((a, b) => a.day - b.day);
}

/** The greatest hits (month 13) has no bonus stages: all 52 weeks are regular tracks. */
export function splitChapter(songs: GameSong[], month = 0) {
  const hasBonus = month !== GREATEST_HITS && songs.length > BONUS_COUNT;
  return {
    regular: hasBonus ? songs.slice(0, -BONUS_COUNT) : songs,
    bonus: hasBonus ? songs.slice(-BONUS_COUNT) : [],
  };
}

export function hasClearedSong(song?: GameSong): boolean {
  if (!song) return false;
  const medal = getMedalForSong(song.id);
  // A Relaxed or first-run finish counts too (monthly build; it keeps no medal or hs_ score).
  return (!!medal && medal !== '') || getHighScore(song.id) > 0 || hasModeFinish(song.id);
}

export interface ChapterProgress {
  regular: GameSong[];
  bonus: GameSong[];
  cleared: number;
  platinums: number;
  bonusUnlocked: boolean;
  complete: boolean;
  /** Greatest hits: a track stays shut until its release day, even once the one before is cleared. */
  timeGated: boolean;
}

export function chapterProgress(songs: GameSong[], meta: ChapterMeta): ChapterProgress {
  const { regular, bonus } = splitChapter(songs, meta.month);
  const cleared = regular.filter(hasClearedSong).length;
  const platinums = getChapterPlatinums(regular.map((s) => s.id));
  return {
    regular,
    bonus,
    cleared,
    platinums,
    bonusUnlocked: bonus.length === 0 || platinums >= meta.platNeeded,
    complete: regular.length > 0 && cleared >= regular.length,
    timeGated: meta.month === GREATEST_HITS,
  };
}

/**
 * Track-level unlock inside a chapter: regular stages open one after another;
 * bonus stages open in order once the chapter's platinum target is met.
 */
export function isStageUnlocked(idx: number, p: ChapterProgress): boolean {
  if (idx < 0) return false;
  const song = idx < p.regular.length ? p.regular[idx] : p.bonus[idx - p.regular.length];
  if (p.timeGated && song && song.day > getCurrentDay()) return false;
  if (idx < p.regular.length) return idx === 0 || hasClearedSong(p.regular[idx - 1]);
  if (!p.bonusUnlocked) return false;
  const b = idx - p.regular.length;
  return b === 0 || hasClearedSong(p.bonus[b - 1]);
}

/** Split a line into plain and highlighted runs for the given words. */
export function highlightRuns(line: string, words: string[]): { text: string; hit: boolean }[] {
  if (!words.length) return [{ text: line, hit: false }];
  const set = new Set(words.map((w) => w.toLowerCase()));
  const runs: { text: string; hit: boolean }[] = [];
  for (const part of line.split(/(\s+)/)) {
    const key = part.toLowerCase().replace(/[’`]/g, "'").replace(/^[^a-z']+|[^a-z']+$/g, '');
    const hit = !!key && (set.has(key) || set.has(key.replace(/in'$/, 'ing')));
    const last = runs[runs.length - 1];
    if (last && last.hit === hit) last.text += part;
    else runs.push({ text: part, hit });
  }
  return runs;
}

export const MOOD_LABEL: Record<string, string> = {
  bright: t('Bright'),
  rising: t('Rising'),
  restless: t('Restless'),
  heavy: t('Heavy'),
};
