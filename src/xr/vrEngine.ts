// ═══════════════════════════════════════════════════════════════
//  PIM VR — headless rhythm engine
//  Same charts, same timing windows (timing.ts) and same accuracy
//  formula as the flat game, with no rendering or React in here, so
//  any front end (WebXR, flat preview, tests) can drive it.
// ═══════════════════════════════════════════════════════════════

import type { Note } from '../game/types';
import { perfectPlusWindow, perfectWindow, goodWindow, missWindow } from '../pages/GamePlay/timing';
import { isDirectionMatch } from '../pages/GamePlay/geometry';

export type Judgment = 'PERFECT+' | 'PERFECT' | 'GOOD' | 'MISS';
export type SwipeDir = NonNullable<Note['swipeDirection']>;

/**
 * Direction of a strike.
 * - a SwipeDir: the strike moved clearly that way
 * - null: a strike with no clear direction (a straight poke); it can't clear swipe notes
 * - undefined: assist mode (keyboard / tap preview); swipe notes accept it
 */
export type StrikeDir = SwipeDir | null | undefined;

export interface VRNoteState {
  note: Note;
  hit: boolean;
  missed: boolean;
  judgment?: Judgment;
  /** Seconds the hit landed (song clock), for the pop animation. */
  hitAt?: number;
  holdActive: boolean;
  holdDone: boolean;
  holdBroken: boolean;
  isMine: boolean;
}

export interface JudgeEvent {
  ns: VRNoteState;
  judgment: Judgment;
  lane: number;
  /** Signed timing error in seconds (negative = early). */
  error: number;
}

export interface VRStats {
  score: number;
  combo: number;
  maxCombo: number;
  perfectPlus: number;
  perfects: number;
  goods: number;
  misses: number;
  holdsDone: number;
  holdsBroken: number;
  judged: number;
  total: number;
}

// Notes with no lane to strike in the flat game's sense; skipped in VR.
const NON_PLAYABLE = new Set<string>(['break', 'warp', 'warp-clear']);

export function isHold(note: Note): boolean {
  return (note.type === 'hold' || note.type === 'hold-swipe') && (note.holdDuration ?? 0) > 0.05;
}

export function requiredDir(note: Note): SwipeDir | undefined {
  if (note.swipeDirection) return note.swipeDirection;
  if (note.type === 'swipe') return 'up';
  if (note.type === 'lift') return 'up';
  return undefined;
}

const BASE_POINTS: Record<Judgment, number> = { 'PERFECT+': 1000, PERFECT: 900, GOOD: 500, MISS: 0 };

export class VREngine {
  readonly notes: VRNoteState[];
  readonly difficulty: number;
  readonly timingProfile?: string;
  readonly stats: VRStats;
  readonly lastNoteEnd: number;
  /** Index of the first note that may still need judging (sliding window). */
  private windowStart = 0;

  constructor(notes: Note[], difficulty: number, timingProfile?: string) {
    this.difficulty = difficulty;
    this.timingProfile = timingProfile;
    this.notes = notes
      .filter((n) => !NON_PLAYABLE.has(n.type) && n.lane >= 0 && n.lane <= 2 && Number.isFinite(n.time))
      .sort((a, b) => a.time - b.time)
      .map((note) => ({
        note,
        hit: false,
        missed: false,
        holdActive: false,
        holdDone: false,
        holdBroken: false,
        isMine: note.type === 'mine',
      }));
    const scored = this.notes.filter((n) => !n.isMine).length;
    this.stats = {
      score: 0, combo: 0, maxCombo: 0,
      perfectPlus: 0, perfects: 0, goods: 0, misses: 0,
      holdsDone: 0, holdsBroken: 0,
      judged: 0, total: scored,
    };
    this.lastNoteEnd = this.notes.reduce((m, n) => Math.max(m, n.note.time + (n.note.holdDuration ?? 0)), 0);
  }

  /** Live accuracy over notes judged so far (flat game's display formula). */
  get accuracy(): number {
    const s = this.stats;
    return s.judged > 0 ? ((s.perfectPlus + s.perfects * 0.9 + s.goods * 0.5) / s.judged) * 100 : 100;
  }

  /** Final accuracy over every note in the chart. */
  get finalAccuracy(): number {
    const s = this.stats;
    return s.total > 0 ? ((s.perfectPlus + s.perfects * 0.9 + s.goods * 0.5) / s.total) * 100 : 0;
  }

  private grade(absErr: number): Judgment {
    const d = this.difficulty, tp = this.timingProfile;
    if (absErr <= perfectPlusWindow(d, tp)) return 'PERFECT+';
    if (absErr <= perfectWindow(d, tp)) return 'PERFECT';
    if (absErr <= goodWindow(d, tp)) return 'GOOD';
    return 'MISS';
  }

  private apply(j: Judgment) {
    const s = this.stats;
    s.judged++;
    if (j === 'MISS') {
      s.misses++;
      s.combo = 0;
      return;
    }
    if (j === 'PERFECT+') s.perfectPlus++;
    else if (j === 'PERFECT') s.perfects++;
    else s.goods++;
    s.combo++;
    s.maxCombo = Math.max(s.maxCombo, s.combo);
    const mult = 1 + Math.min(10, Math.floor(s.combo / 10)) * 0.1;
    s.score += Math.round(BASE_POINTS[j] * mult);
  }

  /**
   * A strike landed in `lane` at song time `t`. Returns the judgment, or null
   * when nothing in the lane was in range (or a swipe note wanted another way).
   */
  strike(lane: number, dir: StrikeDir, t: number): JudgeEvent | null {
    const maxErr = missWindow(this.difficulty, this.timingProfile);
    const clean = goodWindow(this.difficulty, this.timingProfile);
    let best: VRNoteState | null = null;
    let bestErr = Infinity;

    for (let i = this.windowStart; i < this.notes.length; i++) {
      const ns = this.notes[i];
      if (ns.note.time - t > maxErr + 0.15) break;
      if (ns.hit || ns.missed || ns.note.lane !== lane) continue;
      const err = Math.abs(ns.note.time - t);
      if (err > maxErr) continue;
      // Earliest note in the lane wins once it's inside the clean window,
      // so a dense run is never skipped (same rule as the flat game).
      if (err <= clean) { best = ns; bestErr = err; break; }
      if (err < bestErr) { best = ns; bestErr = err; }
    }
    if (!best) return null;

    if (best.isMine) {
      best.hit = true;
      best.hitAt = t;
      best.judgment = 'MISS';
      this.stats.combo = 0;
      this.stats.score = Math.max(0, this.stats.score - 300);
      return { ns: best, judgment: 'MISS', lane, error: t - best.note.time };
    }

    const want = requiredDir(best.note);
    if (want) {
      if (dir === null) return null;
      if (dir !== undefined && !isDirectionMatch(want, dir)) return null;
    }

    const j = this.grade(bestErr);
    best.judgment = j;
    best.hitAt = t;
    if (j === 'MISS') best.missed = true;
    else {
      best.hit = true;
      if (isHold(best.note)) best.holdActive = true;
    }
    this.apply(j);
    return { ns: best, judgment: j, lane, error: t - best.note.time };
  }

  /**
   * Advance the clock: mark notes that slid past as missed, and settle holds.
   * `held(lane)` reports whether the player is still holding that lane.
   */
  tick(t: number, held: (lane: number) => boolean): { missed: VRNoteState[]; holdsDone: VRNoteState[]; holdsBroken: VRNoteState[] } {
    const missed: VRNoteState[] = [];
    const holdsDone: VRNoteState[] = [];
    const holdsBroken: VRNoteState[] = [];
    const maxErr = missWindow(this.difficulty, this.timingProfile);

    for (let i = this.windowStart; i < this.notes.length; i++) {
      const ns = this.notes[i];
      if (ns.note.time - t > maxErr + 0.15) break;

      if (ns.holdActive) {
        const end = ns.note.time + (ns.note.holdDuration ?? 0);
        if (t >= end) {
          ns.holdActive = false;
          ns.holdDone = true;
          this.stats.holdsDone++;
          this.stats.score += 200;
          holdsDone.push(ns);
        } else if (!held(ns.note.lane) && t < end - 0.12) {
          ns.holdActive = false;
          ns.holdBroken = true;
          this.stats.holdsBroken++;
          this.stats.combo = 0;
          holdsBroken.push(ns);
        }
        continue;
      }

      if (!ns.hit && !ns.missed && t - ns.note.time > maxErr) {
        if (ns.isMine) {
          ns.missed = true; // dodged: fine
        } else {
          ns.missed = true;
          ns.judgment = 'MISS';
          this.apply('MISS');
          missed.push(ns);
        }
      }
    }

    // Slide the window past notes that are fully settled.
    while (this.windowStart < this.notes.length) {
      const ns = this.notes[this.windowStart];
      if ((ns.hit || ns.missed) && !ns.holdActive) this.windowStart++;
      else break;
    }

    return { missed, holdsDone, holdsBroken };
  }

  get finished(): boolean {
    return this.windowStart >= this.notes.length;
  }
}
