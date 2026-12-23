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
  /** Head was struck in assist mode (keyboard / tap), so letting go counts as the release swipe. */
  assist: boolean;
  /** Slides: the target lane has been seen empty, so arriving there is a real move. */
  targetArmed: boolean;
  /** Song time the player was last in a lane that keeps this hold alive. */
  lastHeldAt: number;
  /** Slice mode: a hand has the note and is pulling it; judged when the pull lands. */
  pulling: boolean;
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

const SUSTAINED = new Set<string>(['hold', 'hold-swipe', 'slide', 'zigzag']);

export function isHold(note: Note): boolean {
  return SUSTAINED.has(note.type) && (note.holdDuration ?? 0) > 0.05;
}

/** Lane a slide or zigzag has to finish in; undefined for holds that stay put. */
export function slideTarget(note: Note): number | undefined {
  const to = note.targetLane;
  return isHold(note) && to !== undefined && to !== note.lane && to >= 0 && to <= 2 ? to : undefined;
}

/** Direction a hold-swipe has to be let go in. The head itself takes any strike. */
export function releaseDir(note: Note): SwipeDir | undefined {
  if (!isHold(note)) return undefined;
  return note.swipeDirection ?? (note.type === 'hold-swipe' ? 'up' : undefined);
}

/** Lane position along a hold, `k` from 0 (head) to 1 (tail): slides cross over, zigzags weave as they go. */
export function holdLaneAt(note: Note, k: number): number {
  const to = slideTarget(note);
  if (to === undefined) return note.lane;
  const weave = note.type === 'zigzag' ? Math.sin(k * Math.PI * 4) * 0.22 * (note.zigzagAmplitude ?? 1) : 0;
  return note.lane + (to - note.lane) * k + weave;
}

/** Notes judged twice, like the flat game: once at the head, once at the tail. */
function hasTail(note: Note): boolean {
  return releaseDir(note) !== undefined || slideTarget(note) !== undefined;
}

/** Direction the strike on the note's head needs. */
export function requiredDir(note: Note): SwipeDir | undefined {
  if (isHold(note)) return undefined;
  if (note.swipeDirection) return note.swipeDirection;
  if (note.type === 'swipe') return 'up';
  if (note.type === 'lift') return 'up';
  return undefined;
}

// How long a hold survives with nobody in its lane. Slides get longer: the
// striker (or the finger changing keys) is between lanes for a moment.
const HOLD_GRACE = 0.1;
const SLIDE_GRACE = 0.25;
// After a slide or release swipe the mallet is still moving fast; for this long
// it can't clip a note that isn't due yet.
const FOLLOW_THROUGH = 0.2;

const BASE_POINTS: Record<Judgment, number> = { 'PERFECT+': 1000, PERFECT: 900, GOOD: 500, MISS: 0 };

export class VREngine {
  readonly notes: VRNoteState[];
  readonly difficulty: number;
  readonly timingProfile?: string;
  readonly stats: VRStats;
  readonly lastNoteEnd: number;
  /** Index of the first note that may still need judging (sliding window). */
  /** First note still in play; everything before it is settled. */
  windowStart = 0;
  private followThroughUntil = -Infinity;

  /** Seconds past due before a note counts as missed, and how long a hold survives with no hand on it. */
  private readonly lateLimit: number;
  private readonly holdGrace: number;

  constructor(notes: Note[], difficulty: number, timingProfile?: string, rules: 'strike' | 'slice' = 'strike') {
    const slice = rules === 'slice';
    // A missed slice is behind the player almost at once, so it is called at once.
    this.lateLimit = slice ? goodWindow(difficulty, timingProfile) : missWindow(difficulty, timingProfile);
    this.holdGrace = slice ? 0.2 : 0;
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
        assist: false,
        targetArmed: false,
        lastHeldAt: -Infinity,
        pulling: false,
      }));
    const scored = this.notes.reduce((sum, n) => sum + (n.isMine ? 0 : hasTail(n.note) ? 2 : 1), 0);
    this.stats = {
      score: 0, combo: 0, maxCombo: 0,
      perfectPlus: 0, perfects: 0, goods: 0, misses: 0,
      holdsDone: 0, holdsBroken: 0,
      judged: 0, total: scored,
    };
    this.lastNoteEnd = this.notes.reduce((m, n) => Math.max(m, n.note.time + (n.note.holdDuration ?? 0)), 0);
  }

  /** The head was missed, so its tail will never come up for judging. */
  private dropTail(ns: VRNoteState) {
    if (hasTail(ns.note)) this.stats.total--;
  }

  /** Settle the tail of a hold-swipe or slide. */
  private endTail(ns: VRNoteState, judgment: Judgment, lane: number, t: number, error = 0): JudgeEvent {
    ns.holdActive = false;
    if (judgment === 'MISS') {
      ns.holdBroken = true;
      this.stats.holdsBroken++;
    } else {
      ns.holdDone = true;
      this.stats.holdsDone++;
      if (!ns.assist) this.followThroughUntil = t + FOLLOW_THROUGH;
    }
    this.apply(judgment);
    return { ns, judgment, lane, error };
  }

  /** Grade a release swipe at time `t`; anything inside the miss window is at least GOOD. */
  private release(ns: VRNoteState, t: number): JudgeEvent {
    const error = t - (ns.note.time + (ns.note.holdDuration ?? 0));
    const j = this.grade(Math.abs(error));
    return this.endTail(ns, j === 'MISS' ? 'GOOD' : j, ns.note.lane, t, error);
  }

  private noteDue(lane: number, t: number): boolean {
    const w = perfectWindow(this.difficulty, this.timingProfile);
    for (let i = this.windowStart; i < this.notes.length && this.notes[i].note.time - t <= w; i++) {
      const ns = this.notes[i];
      if (!ns.hit && !ns.missed && !ns.isMine && ns.note.lane === lane && Math.abs(ns.note.time - t) <= w) return true;
    }
    return false;
  }

  /** A strike that finishes a hold already in progress, if it is one. */
  private strikeTail(lane: number, dir: StrikeDir, t: number): JudgeEvent | null {
    const maxErr = missWindow(this.difficulty, this.timingProfile);
    for (let i = this.windowStart; i < this.notes.length; i++) {
      const ns = this.notes[i];
      if (ns.note.time - t > maxErr) break;
      if (!ns.holdActive) continue;
      // A note due right now in the target lane gets the strike; being there
      // still finishes the slide on the next tick.
      if (slideTarget(ns.note) === lane) return this.noteDue(lane, t) ? null : this.endTail(ns, 'PERFECT+', lane, t);
      const want = releaseDir(ns.note);
      if (!want || !dir || ns.note.lane !== lane) continue;
      const end = ns.note.time + (ns.note.holdDuration ?? 0);
      if (Math.abs(t - end) <= maxErr && isDirectionMatch(want, dir)) return this.release(ns, t);
    }
    return null;
  }

  /** Live accuracy over notes judged so far (flat game's display formula). */
  get accuracy(): number {
    const s = this.stats;
    return s.judged > 0 ? ((s.perfectPlus + s.perfects * 0.9 + s.goods * 0.5) / s.judged) * 100 : 100;
  }

  /** Final accuracy over every judgment in the chart (heads, plus tails that have one). */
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
    const tail = this.strikeTail(lane, dir, t);
    if (tail) return tail;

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
    if (dir !== undefined && t < this.followThroughUntil && bestErr > clean) return null;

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

    return this.judge(best, t - best.note.time, t, dir === undefined);
  }

  /** Settle a note's head with a known timing error. */
  judge(ns: VRNoteState, error: number, t: number, assist = false): JudgeEvent {
    const j = this.grade(Math.abs(error));
    ns.judgment = j;
    ns.hitAt = t;
    ns.pulling = false;
    if (j === 'MISS') {
      ns.missed = true;
      this.dropTail(ns);
    } else {
      ns.hit = true;
      if (isHold(ns.note)) {
        ns.holdActive = true;
        ns.assist = assist;
        ns.lastHeldAt = t;
      }
    }
    this.apply(j);
    return { ns, judgment: j, lane: ns.note.lane, error };
  }

  /** A note that was caught but never finished. */
  fail(ns: VRNoteState): JudgeEvent {
    ns.pulling = false;
    ns.missed = true;
    ns.judgment = 'MISS';
    this.dropTail(ns);
    this.apply('MISS');
    return { ns, judgment: 'MISS', lane: ns.note.lane, error: 0 };
  }

  /** Throw a held note. Null when it isn't time yet or it went the wrong way. */
  throwHold(ns: VRNoteState, dir: SwipeDir | null, t: number): JudgeEvent | null {
    const want = releaseDir(ns.note);
    const end = ns.note.time + (ns.note.holdDuration ?? 0);
    if (!ns.holdActive || !want || !dir || !isDirectionMatch(want, dir)) return null;
    return Math.abs(t - end) <= goodWindow(this.difficulty, this.timingProfile) ? this.release(ns, t) : null;
  }

  /** Notes that could be judged around `t`, earliest first. */
  *due(t: number): Generator<VRNoteState> {
    const w = this.window;
    for (let i = this.windowStart; i < this.notes.length && this.notes[i].note.time - t <= w; i++) {
      const ns = this.notes[i];
      if (!ns.hit && !ns.missed && !ns.isMine && t - ns.note.time <= w) yield ns;
    }
  }

  /** How far off a hit can be and still count, and how close earns the top grade. */
  get window(): number { return goodWindow(this.difficulty, this.timingProfile); }
  get sharp(): number { return perfectPlusWindow(this.difficulty, this.timingProfile); }

  /**
   * Advance the clock: mark notes that slid past as missed, and settle holds.
   * `held(lane)` reports whether the player is still holding that lane.
   * `tails` carries the judgments for hold-swipes and slides that settled here.
   */
  tick(t: number, held: (lane: number, ns: VRNoteState) => boolean): { missed: VRNoteState[]; tails: JudgeEvent[]; holdsDone: VRNoteState[]; holdsBroken: VRNoteState[] } {
    const missed: VRNoteState[] = [];
    const tails: JudgeEvent[] = [];
    const holdsDone: VRNoteState[] = [];
    const holdsBroken: VRNoteState[] = [];
    const maxErr = missWindow(this.difficulty, this.timingProfile);

    for (let i = this.windowStart; i < this.notes.length; i++) {
      const ns = this.notes[i];
      if (ns.note.time - t > maxErr + 0.15) break;

      if (ns.holdActive) {
        const end = ns.note.time + (ns.note.holdDuration ?? 0);
        if (hasTail(ns.note)) {
          const ev = this.tickTail(ns, t, end, maxErr, (l) => held(l, ns));
          if (ev) tails.push(ev);
          continue;
        }
        if (t >= end) {
          ns.holdActive = false;
          ns.holdDone = true;
          this.stats.holdsDone++;
          this.stats.score += 200;
          holdsDone.push(ns);
        } else if (held(ns.note.lane, ns)) {
          ns.lastHeldAt = t;
        } else if (t < end - 0.12 && t - ns.lastHeldAt >= this.holdGrace) {
          ns.holdActive = false;
          ns.holdBroken = true;
          this.stats.holdsBroken++;
          this.stats.combo = 0;
          holdsBroken.push(ns);
        }
        continue;
      }

      if (!ns.hit && !ns.missed && !ns.pulling && t - ns.note.time > this.lateLimit) {
        if (ns.isMine) {
          ns.missed = true; // dodged: fine
        } else {
          ns.missed = true;
          ns.judgment = 'MISS';
          this.dropTail(ns);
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

    return { missed, tails, holdsDone, holdsBroken };
  }

  /** One frame of a held hold-swipe or slide; returns its judgment once it settles. */
  private tickTail(ns: VRNoteState, t: number, end: number, maxErr: number, held: (lane: number) => boolean): JudgeEvent | null {
    const from = ns.note.lane;
    const to = slideTarget(ns.note);

    if (to !== undefined) {
      // Reaching the target lane finishes a slide at once, as in the flat game.
      if (!held(to)) ns.targetArmed = true;
      else if (ns.targetArmed) return this.endTail(ns, 'PERFECT+', to, t);
      // Anywhere on the way across keeps it alive (a zigzag crosses the middle lane).
      for (let l = Math.min(from, to); l <= Math.max(from, to); l++) if (held(l)) ns.lastHeldAt = t;
      if (t - ns.lastHeldAt > SLIDE_GRACE || t > end + maxErr) return this.endTail(ns, 'MISS', from, t, t - end);
      return null;
    }

    if (held(from)) ns.lastHeldAt = t;
    else if (ns.assist && Math.abs(t - end) <= maxErr) return this.release(ns, t);
    else if (t - ns.lastHeldAt > Math.max(HOLD_GRACE, this.holdGrace)) return this.endTail(ns, 'MISS', from, t, t - end);
    return t > end + maxErr ? this.endTail(ns, 'MISS', from, t, t - end) : null;
  }

  /**
   * Rewind (Signal Lost): the song goes back from `from` to `to`. Notes
   * missed in between come back to be played again; hits stay hits. A
   * hold that was in the middle of being held ends where it was, with no
   * penalty. Returns how many notes came back.
   */
  rewind(to: number, from: number): number {
    let back = 0;
    for (const ns of this.notes) {
      if (ns.holdActive || ns.pulling) {
        ns.holdActive = false;
        ns.pulling = false;
        if (!ns.holdBroken && !ns.holdDone && ns.hit) {
          ns.holdDone = true;
          if (hasTail(ns.note)) this.stats.total--; // its tail goes unjudged, not missed
        }
      }
      if (ns.note.time < to || ns.note.time > from + 0.5 || !ns.missed || ns.isMine) continue;
      ns.missed = false;
      ns.judgment = undefined;
      ns.hitAt = undefined;
      if (hasTail(ns.note)) this.stats.total++;
      this.stats.misses = Math.max(0, this.stats.misses - 1);
      this.stats.judged = Math.max(0, this.stats.judged - 1);
      back++;
    }
    this.windowStart = 0;
    this.followThroughUntil = 0;
    return back;
  }

  /** Count more judgments in the chart (Slice's moving holds each add one for following them). */
  addScored(n: number) {
    this.stats.total += n;
  }

  /** Judge following a moving hold: all the way is PERFECT+, losing it is a MISS. */
  follow(ok: boolean) {
    this.apply(ok ? 'PERFECT+' : 'MISS');
  }

  /** A mine was cut: no judgment, but the combo goes and it costs points. */
  hitMine(ns: VRNoteState, t: number): JudgeEvent {
    ns.hit = true;
    ns.hitAt = t;
    ns.judgment = 'MISS';
    this.stats.combo = 0;
    this.stats.score = Math.max(0, this.stats.score - 300);
    return { ns, judgment: 'MISS', lane: ns.note.lane, error: t - ns.note.time };
  }

  /** Extra points (held beats, followed holds), with the combo's multiplier. Returns what was added. */
  bonus(base: number): number {
    const mult = 1 + Math.min(10, Math.floor(this.stats.combo / 10)) * 0.1;
    const pts = Math.round(base * mult);
    this.stats.score += pts;
    return pts;
  }

  get finished(): boolean {
    return this.windowStart >= this.notes.length;
  }
}
