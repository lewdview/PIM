/**
 * What a good score pays, once per song. The server decides what is really owed:
 * supabase/migrations/20261229180000_score_rewards.sql. Keep the two in step.
 */
import { getDayIndex } from '@/utils/dayCalc';
import { gen1WeeklyNumber } from './gen1';
import { parseSongId } from './songId';

export type ScoreStep = 'score_clear' | 'score_80' | 'score_93' | 'score_bombshell' | 'score_gen1';
export interface ScoreReward {
  id: ScoreStep;
  /** Accuracy that earns it. 0 is any clear. */
  at: number;
  cards: number;
  what: string;
}

const REWARDS: Record<ScoreStep, ScoreReward> = {
  score_clear: { id: 'score_clear', at: 0, cards: 1, what: '1 Gen 0 card' },
  score_80: { id: 'score_80', at: 80, cards: 2, what: '2 more Gen 0 cards' },
  score_93: { id: 'score_93', at: 93, cards: 3, what: '3 more Gen 0 cards, one Rare or better' },
  score_bombshell: { id: 'score_bombshell', at: 93, cards: 1, what: 'This song’s Bombshell card' },
  score_gen1: { id: 'score_gen1', at: 93, cards: 1, what: '1 Gen 1 card' },
};
const GEN0: ScoreReward[] = [REWARDS.score_clear, REWARDS.score_80, REWARDS.score_93];

/** The id a song's rewards are kept under: day-012, day-012_deluxe, audius-timezone-kisses. */
export function rewardSongId(songId: string): string {
  const p = parseSongId(songId);
  if (p.kind === 'day') return `day-${String(p.day).padStart(3, '0')}${p.deluxe ? '_deluxe' : ''}`;
  return songId.startsWith('audius-') ? songId.replace(/_deluxe$/, '') : songId;
}

/** What this chart can pay. Empty for songs with no score reward, and for a weekly song before it's out. */
export function rewardsFor(songId: string | null | undefined): ScoreReward[] {
  const p = parseSongId(songId);
  if (p.kind === 'day') return p.deluxe ? [REWARDS.score_bombshell] : GEN0;
  const weekly = songId?.startsWith('audius-') ? gen1WeeklyNumber(songId.slice(7).replace(/_deluxe$/, '')) : null;
  return weekly && weekly.day <= getDayIndex() - 365 ? [REWARDS.score_gen1] : [];
}

// The packs paid before Dec 29, 2026, and the steps each one covers.
const OLD: Record<string, ScoreStep[]> = {
  free: ['score_clear'], taste: ['score_clear'], special_picks: ['score_clear', 'score_80'],
  alpha: ['score_clear', 'score_80', 'score_93'], prophecy: ['score_clear', 'score_80', 'score_93'],
};
/** The steps already paid, from the payouts ledger's tiers. Old packs never counted toward a Deluxe Bombshell. */
export const paidSteps = (tiers: readonly string[] = []) => new Set<string>(tiers.flatMap((t) => OLD[t] ?? [t]));

/** Every reward on the song's standard chart is in. */
export function allScoreRewards(claimed: Record<string, string[]>, day: number): boolean {
  const paid = paidSteps(claimed[`day-${String(day).padStart(3, '0')}`]);
  return GEN0.every((r) => paid.has(r.id));
}

export const stepLabel = (r: ScoreReward) => (r.at ? `${r.at}%` : 'Clear');
