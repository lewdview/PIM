import { t } from '@/i18n';

export interface ChapterMeta {
  month: number;
  name: string;
  sub: string;
  diff: 'EASY' | 'MEDIUM' | 'HARD' | 'BRUTAL';
  dc: string;
  platNeeded: number;
  mapX: number;
  mapY: number;
  mood: 'light' | 'dark';
}

export const CHAPTERS: ChapterMeta[] = [
  { month: 1,  name: t('JANUARY'),   sub: t('GATEWAY SIGNAL'),   diff: 'EASY',   dc: '#00F5D4', platNeeded: 2, mapX: 18, mapY: 50, mood: 'light' },
  { month: 2,  name: t('FEBRUARY'),  sub: t('EMERGENCE'),         diff: 'EASY',   dc: '#FF60B5', platNeeded: 2, mapX: 26, mapY: 32, mood: 'light' },
  { month: 3,  name: t('MARCH'),     sub: t('STATIC RISE'),       diff: 'EASY',   dc: '#FF7B00', platNeeded: 3, mapX: 38, mapY: 18, mood: 'light' },
  { month: 4,  name: t('APRIL'),     sub: t('FREQUENCY'),         diff: 'MEDIUM', dc: '#2080FF', platNeeded: 3, mapX: 52, mapY: 28, mood: 'dark'  },
  { month: 5,  name: t('MAY'),       sub: t('SIGNAL SURGE'),      diff: 'MEDIUM', dc: '#CCFF00', platNeeded: 3, mapX: 64, mapY: 15, mood: 'light' },
  { month: 6,  name: t('JUNE'),      sub: t('INTERFERENCE'),      diff: 'MEDIUM', dc: '#FF007F', platNeeded: 4, mapX: 76, mapY: 30, mood: 'dark'  },
  { month: 7,  name: t('JULY'),      sub: t('WAVELENGTH'),        diff: 'HARD',   dc: '#FFB700', platNeeded: 4, mapX: 84, mapY: 50, mood: 'light' },
  { month: 8,  name: t('AUGUST'),    sub: t('RESONANCE'),         diff: 'HARD',   dc: '#00FF66', platNeeded: 5, mapX: 76, mapY: 70, mood: 'light' },
  { month: 9,  name: t('SEPTEMBER'), sub: t('DISTORTION'),        diff: 'HARD',   dc: '#FF3333', platNeeded: 5, mapX: 64, mapY: 85, mood: 'dark'  },
  { month: 10, name: t('OCTOBER'),   sub: t('THRESHOLD'),         diff: 'BRUTAL', dc: '#9D4EDD', platNeeded: 5, mapX: 52, mapY: 72, mood: 'dark'  },
  { month: 11, name: t('NOVEMBER'),  sub: t('FRACTURE'),          diff: 'BRUTAL', dc: '#80E5FF', platNeeded: 6, mapX: 38, mapY: 85, mood: 'dark'  },
  { month: 12, name: t('DECEMBER'),  sub: t('TRANSMISSION END'),  diff: 'BRUTAL', dc: '#FF003C', platNeeded: 7, mapX: 26, mapY: 68, mood: 'dark'  },
];

/** The greatest hits build (--month=13): one track from each week of the year, not a month. */
export const GREATEST_HITS_MONTH = 13;
export const GREATEST_HITS_META: ChapterMeta = {
  month: GREATEST_HITS_MONTH, name: t('GREATEST HITS'), sub: t('ONE SONG A WEEK'), diff: 'MEDIUM', dc: '#FFD60A', platNeeded: 7, mapX: 50, mapY: 50, mood: 'dark',
};

/** A chapter's meta by month number, including the greatest hits; January for anything unknown. */
export function chapterMeta(month: number): ChapterMeta {
  if (month === GREATEST_HITS_MONTH) return GREATEST_HITS_META;
  return CHAPTERS.find((c) => c.month === month) ?? CHAPTERS[0];
}

/** "Chapter 03", or "Greatest hits" for the greatest hits build. */
export function chapterLabel(month: number): string {
  return month === GREATEST_HITS_MONTH ? t('Greatest hits') : t('Chapter {n}', { n: String(month).padStart(2, '0') });
}

/**
 * Calculates the imposed difficulty level for a campaign stage.
 * Rules:
 * 1. Each chapter starts at a 'base' difficulty level based on the month.
 * 2. Regular tracks ramp up from that base level towards Level 9.
 * 3. Bonus tracks are always Level 10 (Brutal).
 */
export function calculateCampaignDifficulty(monthNum: number, stageIndex: number, totalRegular: number, isBonus: boolean): number {
  if (isBonus) return 10;

  // Base starting level ramps from 1 (January) to 7 (December)
  // This satisfies "overall easy - brutal by december"
  // The greatest hits spans the whole year in one run, so it starts at January's level.
  const baseLevel = monthNum === GREATEST_HITS_MONTH ? 1 : 1 + Math.floor((monthNum - 1) * (6 / 11));
  
  // Ramp from baseLevel up to 9 for regular tracks
  const targetLevel = 9;
  
  if (totalRegular <= 1) return baseLevel;
  
  const progress = stageIndex / (totalRegular - 1);
  const rawLevel = baseLevel + (targetLevel - baseLevel) * progress;
  
  return Math.max(1, Math.min(10, Math.round(rawLevel)));
}

export type DifficultyTier = 'EASY' | 'MEDIUM' | 'HARD' | 'BRUTAL';

/** Map a numeric difficulty level (1-10) to a campaign tier label. */
export function levelToTier(level: number): DifficultyTier {
  if (level <= 3) return 'EASY';
  if (level <= 5) return 'MEDIUM';
  if (level <= 7) return 'HARD';
  return 'BRUTAL';
}

/** Map a campaign tier to its numeric level range [min, max]. */
export function tierToLevelRange(tier: DifficultyTier): [number, number] {
  switch (tier) {
    case 'EASY': return [1, 3];
    case 'MEDIUM': return [4, 5];
    case 'HARD': return [6, 7];
    case 'BRUTAL': return [8, 10];
  }
}
