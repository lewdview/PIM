// ═══════════════════════════════════════════════════════════════
//  PIM VR — Slice
//  Notes come through the air and the player cuts them with their hands.
//  Same charts and timing as the rest of PIM; what changes is what a
//  hand does to each kind of note:
//    tap, accent    slice it
//    hold           hit the circle, then stay with it; long holds move up,
//                   down and across on the beat and the hand follows,
//                   scoring every beat it stays on
//    slide          catch it and carry it over to the next sector
//    swipe          catch it and yank it the way it points
//    hold-swipe     hold the mic, then throw it
//  Catching never asks for a closed fist. Headsets are slow to see one,
//  so a hand being there is what counts and timing is taken on contact.
// ═══════════════════════════════════════════════════════════════

import type * as THREE from 'three';
import type { Note } from '../game/types';
import { isHold, releaseDir, requiredDir, slideTarget, type JudgeEvent, type SwipeDir, type VREngine, type VRNoteState } from './vrEngine';

/** Heights notes fly at, in metres from the stage origin. The head is at about 0.55. */
export const LEVELS = [0.0, 0.2, 0.4] as const;
export const SECTOR_HALF = 0.21;

/** Where a hand is this frame, in stage space. Filled in by VRInput. */
export interface Body {
  id: number;
  seen: boolean;
  isHand: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  /** Everything on the hand that can cut, now and last frame. */
  points: THREE.Vector3[];
  prev: THREE.Vector3[];
}

// ── Chart ──────────────────────────────────────────────────────────────────

/**
 * Two hands are fewer than three fingers. Where a held note is still running
 * when the chart needs both hands, it ends early, just in time to let go. One
 * too short to be worth catching becomes a slice or a pull. No note is dropped.
 */
export function fitToTwoHands(source: Note[]): Note[] {
  const notes = source.filter((n) => n.type !== 'break').map((n) => ({ ...n })).sort((a, b) => a.time - b.time);
  const FREE = 0.14; // seconds between letting go and the next cut
  let running: Note[] = [];
  for (let i = 0; i < notes.length;) {
    const t = notes[i].time;
    let j = i;
    while (j < notes.length && notes[j].time - t < 0.06) j++;
    const group = notes.slice(i, j).filter((n) => n.type !== 'mine');
    running = running.filter((n) => n.time + (n.holdDuration ?? 0) > t - FREE + 0.02);
    while (running.length && running.length + group.length > 2) {
      const n = running.shift()!;
      const left = t - FREE - n.time;
      if (left >= 0.3) { n.holdDuration = left; continue; }
      const to = slideTarget(n), dir = releaseDir(n);
      n.holdDuration = undefined;
      n.type = to !== undefined || dir ? 'swipe' : 'tap';
      n.swipeDirection = to !== undefined ? (to > n.lane ? 'right' : 'left') : dir;
      n.targetLane = undefined;
    }
    running.push(...group.filter(isHold));
    i = j;
  }
  return notes;
}

function seeded(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let x = Math.imul(h ^ (h >>> 15), 1 | h);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Give every note a height, in two-bar phrases so the arms follow shapes and
 * not noise. Quiet stages stay around the chest; the drops use full reach.
 * The same song is always laid out the same way.
 */
export function noteHeights(notes: VRNoteState[], bpm: number, stageStarts: number[], seed: string): Float32Array {
  const rnd = seeded(`${seed}:heights`);
  const phrase = (60 / Math.max(40, bpm || 120)) * 8;
  type Shape = (k: number, lane: number) => number;
  const calm: Shape[] = [() => 1, (k) => (k % 4 < 2 ? 1 : 0), (_, l) => (l === 1 ? 1 : 0), (_, l) => (l === 1 ? 2 : 1)];
  const big: Shape[] = [
    (k) => [0, 1, 2, 1][k % 4], (k) => (k % 2 ? 2 : 0), (k) => Math.min(2, Math.floor((k % 6) / 2)),
    (k) => 2 - Math.min(2, Math.floor((k % 6) / 2)), (_, l) => (l === 1 ? 0 : 2), (_, l) => (l === 1 ? 2 : 0),
  ];
  const out = new Float32Array(notes.length);
  const lastInLane: { t: number; y: number }[] = [0, 1, 2].map(() => ({ t: -9, y: 1 }));
  let cur = -1, shape = calm[0], k = 0, lastT = -9, lastY = 1;
  notes.forEach((ns, i) => {
    const n = ns.note;
    const p = Math.floor(n.time / phrase);
    if (p !== cur) {
      cur = p;
      k = 0;
      const stage = stageStarts.filter((s) => n.time >= s - 0.05).length;
      const pool = stage === 3 || stage === 5 || (stage !== 1 && rnd() < 0.45) ? big : calm;
      shape = pool[Math.floor(rnd() * pool.length)];
    }
    const together = n.time - lastT < 0.06;
    let y = together ? lastY : shape(k++, n.lane);
    const dir = requiredDir(n);
    if (isHold(n)) y = Math.max(1, y); // mics stay up where a mic belongs
    if (dir === 'up') y = 0; // room to pull upward
    else if (dir) y = 1;
    // No time to change height for a quick repeat in the same lane.
    const prev = lastInLane[n.lane];
    if (n.time - prev.t < 0.24 && !dir) y = prev.y;
    lastInLane[n.lane] = { t: n.time + (n.holdDuration ?? 0), y };
    lastT = n.time;
    lastY = y;
    out[i] = LEVELS[y];
  });
  return out;
}

// ── Moving holds ───────────────────────────────────────────────────────────

/** Holds at least this long move; shorter ones stay put. */
export const MOVE_MIN = 0.95;
/** Each move takes this share of its beat; the rest of the beat it rests, so the hand can settle. */
const MOVE_SHARE = 0.55;

/**
 * Where a hold goes. Key i is where it is once the move that starts on
 * beat t[i] has eased in over MOVE_SHARE of a step. Lanes are 0 to 2,
 * heights are levels.
 */
export interface HoldPath { t: number[]; lane: number[]; level: number[]; step: number; }

const ease = (k: number) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));

/** Lane (fractional) and height of a path at a time. */
export function pathAt(p: HoldPath, time: number): { lane: number; y: number } {
  // Key i is reached by moving from key i-1, starting on its beat t[i].
  let i = 0;
  while (i < p.t.length - 1 && time >= p.t[i + 1]) i++;
  const from = Math.max(0, i - 1);
  const k = i === 0 ? 1 : ease((time - p.t[i]) / (p.step * MOVE_SHARE));
  return { lane: p.lane[from] + (p.lane[i] - p.lane[from]) * k, y: LEVELS[p.level[from]] + (LEVELS[p.level[i]] - LEVELS[p.level[from]]) * k };
}

/**
 * Give long holds a route: up, down and across on the beat, more of it in
 * the big stages. A hold never moves into or through a lane where another
 * note is due while it's there, so the other hand always has its own lane.
 * The same song always moves the same way.
 */
export function holdPaths(notes: VRNoteState[], heights: Float32Array, bpm: number, stageStarts: number[], seed: string): Map<VRNoteState, HoldPath> {
  const rnd = seeded(`${seed}:paths`);
  const beat = 60 / Math.max(40, bpm || 120);
  const step = beat >= 0.4 ? beat : beat * 2;
  const out = new Map<VRNoteState, HoldPath>();
  // Busy spans per lane: every other note, and the whole of every hold.
  const busy: { lane: number; a: number; b: number; ns: VRNoteState }[] = notes.map((ns) => ({
    lane: ns.note.lane, a: ns.note.time - 0.3, b: ns.note.time + (ns.note.holdDuration ?? 0) + 0.3, ns,
  }));
  const free = (lane: number, a: number, b: number, self: VRNoteState) =>
    busy.every((u) => u.ns === self || u.lane !== lane || u.b < a || u.a > b);
  notes.forEach((ns, i) => {
    const n = ns.note, dur = n.holdDuration ?? 0;
    if (!isHold(n) || slideTarget(n) !== undefined || dur < MOVE_MIN) return;
    const stage = stageStarts.filter((s) => n.time >= s - 0.05).length;
    const lively = stage === 3 || stage === 5 ? 0.85 : stage === 1 ? 0.5 : 0.7;
    const end = n.time + dur;
    // Heights are stored as float32, so find the nearest level rather than an exact match.
    const level0 = LEVELS.reduce((best, v, k) => (Math.abs(v - heights[i]) < Math.abs(LEVELS[best] - heights[i]) ? k : best), 0);
    const p: HoldPath = { t: [n.time], lane: [n.lane], level: [level0], step };
    // Moves land on the beats after the hit; the last one leaves time to settle before the end.
    for (let tk = n.time + step; tk < end - step * MOVE_SHARE - 0.1; tk += step) {
      const lane = p.lane[p.lane.length - 1], level = p.level[p.level.length - 1];
      const options: [number, number][] = [];
      if (rnd() < lively) {
        for (const dl of [-1, 1]) {
          const to = lane + dl;
          // Across: the lane it moves into has to be clear for the rest of the hold.
          if (to >= 0 && to <= 2 && free(to, tk, end, ns)) options.push([to, level], [to, level]);
        }
        for (const dy of [-1, 1]) if (level + dy >= 0 && level + dy <= 2) options.push([lane, level + dy]);
        // Now and then all the way across, if the middle is clear too.
        if ((lane === 0 || lane === 2) && free(1, tk, end, ns) && free(2 - lane, tk, end, ns) && rnd() < 0.3) options.push([2 - lane, level]);
      }
      const [nl, ny] = options.length ? options[Math.floor(rnd() * options.length)] : [lane, level];
      p.t.push(tk);
      p.lane.push(nl);
      p.level.push(ny);
    }
    // Only holds that really go somewhere count as moving.
    if (p.lane.some((l, k) => l !== p.lane[0] || p.level[k] !== p.level[0])) {
      out.set(ns, p);
      // Its lanes are taken while it's in them.
      busy.push(...p.lane.map((l) => ({ lane: l, a: n.time, b: end + 0.3, ns })));
    }
  });
  return out;
}

// ── Judging ────────────────────────────────────────────────────────────────

const CUT_REACH = 0.24; // a point this close to a note's centre is through it
const CUT_SPEED_HAND = 0.8; // m/s; tracking rounds off fast motion, so bare hands read slower
const CUT_SPEED_GRIP = 1.1;
const RECUT_SECONDS = 0.16;
const RECUT_DISTANCE = 0.24;
const CATCH_REACH = 0.36; // up and down, for swipes; holds take the whole sector
const PULL_DISTANCE = 0.15;
const PULL_SECONDS = 0.55;
const THROW_SPEED = 0.9;
const FOLLOW_REACH = 0.3; // how far across from a moving hold a hand can be and still have it
const FOLLOW_RISE = 0.17; // and up or down: under a level's step, so a move up or down has to be followed
const MINE_SPEED = 1.4; // m/s: a swing, not a hand on its way somewhere
const MINE_REACH = 0.13;
const BEAT_POINTS = 150; // every beat a hold is kept
const FOLLOW_BONUS = 500; // followed a moving hold all the way
const LOST_SECONDS = 0.25;

export type SliceKind = 'cut' | 'catch' | 'pull' | 'throw' | 'miss' | 'mine';
export interface SliceEvent {
  kind: SliceKind;
  ev: JudgeEvent;
  body: number;
  x: number;
  y: number;
  /** Which way the hand was moving, unit length. */
  dx: number;
  dy: number;
}

interface HandMemory {
  sector: number;
  lastSeen: number;
  holding: VRNoteState | null;
  pull: { ns: VRNoteState; x: number; y: number; at: number; error: number } | null;
  /** Through a note that isn't quite due: keep the best moment until the swing leaves it. */
  early: { ns: VRNoteState; error: number; dx: number; dy: number } | null;
  cutAt: number;
  cutX: number;
  cutY: number;
  x: number;
  y: number;
}

const VEC: Record<SwipeDir, [number, number]> = {
  up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0],
  'up-left': [-0.707, 0.707], 'up-right': [0.707, 0.707], 'down-left': [-0.707, -0.707], 'down-right': [0.707, -0.707],
};

/** Distance from point (x, y) to the segment a→b, flat against the player. */
function segmentGap(a: THREE.Vector3, b: THREE.Vector3, x: number, y: number): number {
  const ux = b.x - a.x, uy = b.y - a.y;
  const len = ux * ux + uy * uy;
  const k = len > 1e-8 ? Math.max(0, Math.min(1, ((x - a.x) * ux + (y - a.y) * uy) / len)) : 0;
  return Math.hypot(a.x + ux * k - x, a.y + uy * k - y);
}

export class SliceJudge {
  private mem = new Map<number, HandMemory>();
  /** Metres the hands have covered this run. */
  travelled = 0;
  private yOf = new Map<VRNoteState, number>();
  private engine: VREngine;
  private laneX: (lane: number) => number;
  private paths: Map<VRNoteState, HoldPath>;
  private beat: number;
  private now = 0;
  private payFrom = 0;
  /** Moving holds in play, whoever has them now. */
  private carried = new Set<VRNoteState>();
  /** Per hold: beats paid so far, whether it ever came off its path, whether the bonus is paid. */
  private kept = new Map<VRNoteState, { beats: number; slipped: boolean; done: boolean }>();
  /** Points from holds this run, for the results. */
  holdPoints = 0;

  constructor(engine: VREngine, heights: Float32Array, laneX: (lane: number) => number, song?: { bpm: number; stageStarts: number[]; seed: string }) {
    this.engine = engine;
    this.laneX = laneX;
    engine.notes.forEach((ns, i) => this.yOf.set(ns, heights[i]));
    this.paths = song ? holdPaths(engine.notes, heights, song.bpm, song.stageStarts, song.seed) : new Map();
    // Points come every beat of the song, even where moves come every other beat.
    this.beat = 60 / Math.max(40, song?.bpm || 120);
    // Following a moving hold is judged too, so it counts toward accuracy.
    engine.addScored(this.paths.size);
  }

  /** After a rewind: hands let go of everything and start fresh. */
  rewind() {
    for (const m of this.mem.values()) {
      m.holding = null;
      m.pull = null;
      m.early = null;
    }
    this.carried.clear();
    this.payFrom = 0;
  }

  /** The route a hold takes, if it moves. */
  path(ns: VRNoteState): HoldPath | undefined {
    return this.paths.get(ns);
  }

  /** Where a note is at a moment, in stage x and height. Static notes stay where they are. */
  where(ns: VRNoteState, time: number): { x: number; y: number } {
    const p = this.paths.get(ns);
    if (!p) return { x: this.laneX(ns.note.lane), y: this.height(ns) };
    const at = pathAt(p, time);
    const lo = Math.floor(Math.min(1.999, at.lane));
    return { x: this.laneX(lo) + (this.laneX(lo + 1) - this.laneX(lo)) * (at.lane - lo), y: at.y };
  }

  height(ns: VRNoteState): number {
    return this.yOf.get(ns) ?? LEVELS[1];
  }

  /** The hand that has this note, for drawing it in their grip. */
  holder(ns: VRNoteState): number | null {
    for (const [id, m] of this.mem) if (m.holding === ns || m.pull?.ns === ns) return id;
    return null;
  }

  private memory(id: number): HandMemory {
    let m = this.mem.get(id);
    if (!m) this.mem.set(id, (m = { sector: -1, lastSeen: -9, holding: null, pull: null, early: null, cutAt: -9, cutX: 9, cutY: 9, x: 9, y: 9 }));
    return m;
  }

  /** Which box of air a hand is in. The line between two is sticky, so a hand resting on it doesn't flicker. */
  private sectorOf(b: Body, was: number): number {
    const { x, y, z } = b.pos;
    if (Math.abs(x) > 0.95 || y < -0.45 || y > 1.05 || z < -0.7 || z > 0.48) return -1;
    if (was >= 0 && Math.abs(x - this.laneX(was)) < SECTOR_HALF + 0.035) return was;
    return x < -SECTOR_HALF ? 0 : x > SECTOR_HALF ? 2 : 1;
  }

  /** Is a hand keeping `ns` alive in `lane`? A slide only moves with the hand that caught it. */
  held(lane: number, ns: VRNoteState): boolean {
    // A moving hold is kept by any hand that's on it, wherever it has got to.
    if (this.paths.has(ns)) return this.onPath(ns, this.now);
    const carried = slideTarget(ns.note) !== undefined;
    for (const m of this.mem.values()) if (m.sector === lane && (!carried || m.holding === ns)) return true;
    return false;
  }

  private onPath(ns: VRNoteState, t: number): boolean {
    const at = this.where(ns, t);
    for (const m of this.mem.values()) if (t - m.lastSeen < LOST_SECONDS && Math.hypot((m.x - at.x) / FOLLOW_REACH, (m.y - at.y) / FOLLOW_RISE) < 1) return true;
    return false;
  }

  /** Points for keeping holds: every beat they're kept, and a bonus for following a moving one to the end. */
  private payHolds(t: number) {
    const engine = this.engine, notes = engine.notes;
    while (this.payFrom < notes.length && notes[this.payFrom].note.time + (notes[this.payFrom].note.holdDuration ?? 0) < t - 2) this.payFrom++;
    for (let i = this.payFrom; i < notes.length; i++) {
      const ns = notes[i];
      if (ns.note.time > t) break;
      if (!isHold(ns.note) || !ns.hit || ns.judgment === 'MISS') continue;
      let k = this.kept.get(ns);
      if (!k) this.kept.set(ns, (k = { beats: 0, slipped: false, done: false }));
      if (k.done) continue;
      const end = ns.note.time + (ns.note.holdDuration ?? 0);
      const moving = this.paths.has(ns);
      if (ns.holdActive) {
        const on = moving ? this.onPath(ns, t) : true; // the engine already ends a static hold that's let go
        if (!on && t - ns.lastHeldAt > 0.2) k.slipped = true;
        const beats = Math.floor((Math.min(t, end) - ns.note.time) / this.beat);
        if (on && beats > k.beats) {
          this.holdPoints += engine.bonus(BEAT_POINTS * (beats - k.beats));
          k.beats = beats;
        }
        continue;
      }
      k.done = true;
      if (moving) {
        const followed = !k.slipped && !ns.holdBroken && t >= end - 0.15;
        engine.follow(followed);
        if (followed) this.holdPoints += engine.bonus(FOLLOW_BONUS);
      }
    }
  }

  update(t: number, dt: number, bodies: Body[]): SliceEvent[] {
    const out: SliceEvent[] = [];
    const engine = this.engine;
    this.now = t;

    for (const b of bodies) {
      const m = this.memory(b.id);
      if (b.seen) {
        m.lastSeen = t;
        m.x = b.pos.x;
        m.y = b.pos.y;
        m.sector = this.sectorOf(b, m.sector);
        this.travelled += Math.min(6, b.vel.length()) * dt;
      } else if (t - m.lastSeen > LOST_SECONDS) m.sector = -1;
      if (m.holding && !m.holding.holdActive) m.holding = null;

      const speed = Math.hypot(b.vel.x, b.vel.y) || 1e-6;
      const dx = b.vel.x / speed, dy = b.vel.y / speed;

      // Throwing a mic
      if (m.holding && b.seen && speed > THROW_SPEED) {
        const dir = (Object.keys(VEC) as SwipeDir[]).reduce((p, q) => (VEC[q][0] * dx + VEC[q][1] * dy > VEC[p][0] * dx + VEC[p][1] * dy ? q : p));
        const ev = engine.throwHold(m.holding, dir, t);
        if (ev) {
          m.holding = null;
          this.spend(m, b, t);
          out.push({ kind: 'throw', ev, body: b.id, x: b.pos.x, y: b.pos.y, dx, dy });
        }
      }

      // Pulling a swipe
      if (m.pull) {
        const { ns, x, y, at, error } = m.pull;
        const [vx, vy] = VEC[requiredDir(ns.note) ?? 'up'];
        const moved = (b.pos.x - x) * vx + (b.pos.y - y) * vy;
        if (b.seen && moved > PULL_DISTANCE) {
          m.pull = null;
          this.spend(m, b, t);
          out.push({ kind: 'pull', ev: engine.judge(ns, error, t), body: b.id, x: b.pos.x, y: b.pos.y, dx: vx, dy: vy });
        } else if (t - at > PULL_SECONDS) {
          m.pull = null;
          out.push({ kind: 'miss', ev: engine.fail(ns), body: b.id, x: b.pos.x, y: b.pos.y, dx, dy });
        }
      }
    }

    // A moving hold belongs to whichever hand is on it: a hand that leaves it is
    // free to cut again, and one that picks it up can carry it and throw it.
    for (const ns of [...this.carried]) {
      if (!ns.holdActive) { this.carried.delete(ns); continue; }
      const at = this.where(ns, t);
      const near = (m: HandMemory) => t - m.lastSeen < LOST_SECONDS && Math.hypot((m.x - at.x) / FOLLOW_REACH, (m.y - at.y) / FOLLOW_RISE) < 1;
      const ms = [...this.mem.values()];
      for (const m of ms) if (m.holding === ns && !near(m)) m.holding = null;
      if (!ms.some((m) => m.holding === ns)) {
        const taker = ms.find((m) => near(m) && !m.holding && !m.pull);
        if (taker) taker.holding = ns;
      }
    }
    for (const m of this.mem.values()) if (m.holding && !m.holding.holdActive) m.holding = null;

    const claimed = new Set<number>(); // one hand, one note per frame
    for (const ns of engine.due(t)) {
      if (ns.pulling) continue;
      const lane = ns.note.lane, nx = this.laneX(lane), ny = this.height(ns);
      const hold = isHold(ns.note);
      const error = t - ns.note.time;
      const dir = requiredDir(ns.note);
      const ready = error >= -engine.sharp * 0.8;

      const free = bodies.filter((b) => {
        const m = this.memory(b.id);
        return b.seen && !claimed.has(b.id) && !m.holding && !m.pull && m.sector === lane;
      }).sort((p, q) => Math.hypot(p.pos.x - nx, p.pos.y - ny) - Math.hypot(q.pos.x - nx, q.pos.y - ny));

      if (isHold(ns.note) || dir) {
        for (const b of free) {
          const m = this.memory(b.id);
          // Holds start as a circle to hit, so the hand has to be at its height too.
          if ((dir || hold) && Math.abs(b.pos.y - ny) > CATCH_REACH) continue;
          // Already sweeping the right way counts as catching it on the move.
          const sweeping = !!dir && b.vel.x * VEC[dir][0] + b.vel.y * VEC[dir][1] > THROW_SPEED && t - m.cutAt > RECUT_SECONDS;
          if (!ready && !sweeping) continue;
          claimed.add(b.id);
          if (dir) {
            ns.pulling = true;
            m.pull = { ns, x: b.pos.x, y: b.pos.y, at: t, error };
          } else {
            m.holding = ns;
            if (this.paths.has(ns)) this.carried.add(ns);
            out.push({ kind: 'catch', ev: engine.judge(ns, error, t), body: b.id, x: b.pos.x, y: b.pos.y, dx: 0, dy: 0 });
          }
          break;
        }
        continue;
      }

      for (const b of free) {
        const m = this.memory(b.id);
        const speed = Math.hypot(b.vel.x, b.vel.y, b.vel.z);
        const flat = Math.hypot(b.vel.x, b.vel.y) || 1e-6;
        const armed = t - m.cutAt > RECUT_SECONDS || Math.hypot(b.pos.x - m.cutX, b.pos.y - m.cutY) > RECUT_DISTANCE;
        if (!armed || speed < (b.isHand ? CUT_SPEED_HAND : CUT_SPEED_GRIP)) continue;
        if (b.pos.z < -0.6 || b.pos.z > 0.42) continue;
        if (!b.points.some((p, i) => segmentGap(b.prev[i] ?? p, p, nx, ny) < CUT_REACH)) continue;
        const cut = { ns, error, dx: b.vel.x / flat, dy: b.vel.y / flat };
        claimed.add(b.id);
        if (ready) {
          m.early = null;
          this.spend(m, b, t);
          out.push({ kind: 'cut', ev: engine.judge(ns, error, t), body: b.id, x: nx, y: ny, dx: cut.dx, dy: cut.dy });
        } else m.early = cut;
        break;
      }
    }

    this.payHolds(t);

    // Mines: a swing through one costs the combo and points.
    for (let i = engine.windowStart; i < engine.notes.length; i++) {
      const ns = engine.notes[i];
      if (ns.note.time - t > 0.1) break;
      if (!ns.isMine || ns.hit || ns.missed || t - ns.note.time > 0.1) continue;
      const nx = this.laneX(ns.note.lane), ny = this.height(ns);
      // Only a real swing sets one off, right through it: a hand drifting between notes doesn't.
      const b = bodies.find((b) => b.seen && !claimed.has(b.id) && Math.hypot(b.vel.x, b.vel.y, b.vel.z) > MINE_SPEED
        && b.pos.z > -0.6 && b.pos.z < 0.42 && b.points.some((p, k) => segmentGap(b.prev[k] ?? p, p, nx, ny) < MINE_REACH));
      if (b) out.push({ kind: 'mine', ev: engine.hitMine(ns, t), body: b.id, x: nx, y: ny, dx: 0, dy: 1 });
    }

    // A swing that went through a note ahead of the beat and has now left it: early, by that much.
    for (const b of bodies) {
      const m = this.memory(b.id);
      if (!m.early || claimed.has(b.id)) continue;
      const { ns, error, dx, dy } = m.early;
      m.early = null;
      if (ns.hit || ns.missed) continue;
      this.spend(m, b, t);
      out.push({ kind: 'cut', ev: engine.judge(ns, error, t), body: b.id, x: this.laneX(ns.note.lane), y: this.height(ns), dx, dy });
    }
    return out;
  }

  private spend(m: HandMemory, b: Body, t: number) {
    m.cutAt = t;
    m.cutX = b.pos.x;
    m.cutY = b.pos.y;
  }
}
