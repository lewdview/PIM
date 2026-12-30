/**
 * What this player has already got the hang of. Songs are built from three moves, so that's all there is to teach.
 * A move is taught while it's new, stops once they land it a few times, and comes back if they start missing it.
 */
import type { NoteType } from '@/game/types';
import { useVaultStore } from '@/store/useVaultStore';

export type Move = 'tap' | 'hold' | 'swipe';
export interface MoveSkill { hits: number; missRow: number }
export type CoachState = Record<Move, MoveSkill>;

export const LANDED = 4;
export const STRUGGLING = 3;
const KEY = 'pim_play_coach_v1';

export function moveOf(type: NoteType): Move | null {
  if (type === 'hold' || type === 'hold-swipe' || type === 'slide') return 'hold';
  if (type === 'swipe') return 'swipe';
  return type === 'tap' || type === 'accent' || type === 'double' ? 'tap' : null;
}

/** True until they clear a song. The first song can't be failed. */
export function isFirstSong(): boolean {
  return !Object.values(useVaultStore.getState().medals).some((m) => m && m !== 'NONE');
}

export function loadCoach(fresh = false): CoachState {
  const known = !fresh && !isFirstSong(); // Someone who has cleared a song knows the moves.
  const blank = (): MoveSkill => ({ hits: known ? LANDED : 0, missRow: 0 });
  const state: CoachState = { tap: blank(), hold: blank(), swipe: blank() };
  if (fresh) return state;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    for (const m of Object.keys(state) as Move[]) if (Number.isFinite(saved[m]?.hits)) state[m].hits = Math.max(state[m].hits, saved[m].hits);
  } catch { /* storage blocked: teach again */ }
  return state;
}

export function saveCoach(state: CoachState) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage blocked */ }
}

export const needsHelp = (s: MoveSkill) => s.hits < LANDED || s.missRow >= STRUGGLING;

/** One note landed or missed. After a rough patch, two good ones in a row and the tip goes away again. */
export function learn(s: MoveSkill, landed: boolean) {
  if (!landed) { s.missRow++; if (s.missRow === STRUGGLING) s.hits = Math.min(s.hits, LANDED - 2); return; }
  s.hits++;
  s.missRow = 0;
}
