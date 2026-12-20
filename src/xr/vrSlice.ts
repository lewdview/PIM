// ═══════════════════════════════════════════════════════════════
//  PIM VR — Slice
//  Notes come through the air and the player cuts them with their hands.
//  Same charts and timing as the rest of PIM; what changes is what a
//  hand does to each kind of note:
//    tap, accent    slice it
//    hold           a microphone: put a hand in its sector and stay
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
const LOST_SECONDS = 0.25;

export type SliceKind = 'cut' | 'catch' | 'pull' | 'throw' | 'miss';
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

  constructor(engine: VREngine, heights: Float32Array, laneX: (lane: number) => number) {
    this.engine = engine;
    this.laneX = laneX;
    engine.notes.forEach((ns, i) => this.yOf.set(ns, heights[i]));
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
    if (!m) this.mem.set(id, (m = { sector: -1, lastSeen: -9, holding: null, pull: null, early: null, cutAt: -9, cutX: 9, cutY: 9 }));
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
    const carried = slideTarget(ns.note) !== undefined;
    for (const m of this.mem.values()) if (m.sector === lane && (!carried || m.holding === ns)) return true;
    return false;
  }

  update(t: number, dt: number, bodies: Body[]): SliceEvent[] {
    const out: SliceEvent[] = [];
    const engine = this.engine;

    for (const b of bodies) {
      const m = this.memory(b.id);
      if (b.seen) {
        m.lastSeen = t;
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

    const claimed = new Set<number>(); // one hand, one note per frame
    for (const ns of engine.due(t)) {
      if (ns.pulling) continue;
      const lane = ns.note.lane, nx = this.laneX(lane), ny = this.height(ns);
      const error = t - ns.note.time;
      const dir = requiredDir(ns.note);
      const ready = error >= -engine.sharp * 0.8;

      const free = bodies.filter((b) => {
        const m = this.memory(b.id);
        return b.seen && !claimed.has(b.id) && !m.holding && !m.pull && m.sector === lane;
      }).sort((p, q) => Math.abs(p.pos.y - ny) - Math.abs(q.pos.y - ny));

      if (isHold(ns.note) || dir) {
        for (const b of free) {
          const m = this.memory(b.id);
          if (dir && Math.abs(b.pos.y - ny) > CATCH_REACH) continue;
          // Already sweeping the right way counts as catching it on the move.
          const sweeping = !!dir && b.vel.x * VEC[dir][0] + b.vel.y * VEC[dir][1] > THROW_SPEED && t - m.cutAt > RECUT_SECONDS;
          if (!ready && !sweeping) continue;
          claimed.add(b.id);
          if (dir) {
            ns.pulling = true;
            m.pull = { ns, x: b.pos.x, y: b.pos.y, at: t, error };
          } else {
            m.holding = ns;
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
