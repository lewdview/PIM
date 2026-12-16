// ═══════════════════════════════════════════════════════════════
//  PIM VR — the ride
//  The world stands still and the player travels through it. A song's
//  course is laid out once, before it starts: distance along the track
//  is song time x speed, so a note's place in the world is fixed and the
//  rider reaches it exactly when it is due.
//
//  The course follows the chart's five stages. Stages 3 and 5 sit on the
//  song's drops, so the track climbs into them and crests on the beat,
//  then runs the set piece for the song's archetype: what the flat game
//  does with a camera change is a place here.
//
//  Comfort rules, since every turn is one the body doesn't feel:
//  - heading and slope swing around straight ahead and never wind up
//  - speed is constant while notes are playing
//  - rolls turn around the rider's head, not their feet
//  - 'smooth' keeps the horizon level; 'rush' banks and leans but never
//    turns over; 'coaster' does barrel rolls
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import type { TrackArchetype } from '../pages/GamePlay/archetypes';

export const RIDE_MODES = ['smooth', 'rush', 'coaster'] as const;
export type RideMode = (typeof RIDE_MODES)[number];
export type SectionKind = 'runway' | 'bends' | 'tunnel' | 'helix' | 'hills' | 'matrix' | 'void';

export interface Section {
  kind: SectionKind;
  stage: number;
  /** Song time, seconds. */
  t0: number;
  t1: number;
}

const DEG = Math.PI / 180;

/** Seconds the ride takes to pull away before the song starts. */
export const LAUNCH = 3.5;
const RUN_OUT = 1.6; // seconds of travel the ride coasts through as it stops
const STEP = 0.5; // metres between stored frames
const HEAD_UP = 0.55; // rider's head above the track: the axis rolls turn around
const BEHIND = 8; // metres of track behind the start
const AHEAD = 110; // and past the end, so the course never visibly stops

const SET_PIECE: Record<TrackArchetype, SectionKind> = {
  cyber_tunnel: 'tunnel',
  radial_orbit: 'tunnel',
  corkscrew_slide: 'helix',
  wave_coaster: 'hills',
  horizontal_drift: 'hills',
  matrix_split: 'matrix',
};

const ease = (x: number) => { const k = Math.max(0, Math.min(1, x)); return k * k * k * (k * (k * 6 - 15) + 10); };

/** Swing of each section: [degrees, seconds per cycle] for heading and slope. */
interface Swing { yaw: [number, number]; pitch: [number, number]; }
const SMOOTH: Record<SectionKind, Swing> = {
  runway: { yaw: [2, 14], pitch: [0, 8] },
  bends: { yaw: [13, 11], pitch: [2, 9] },
  tunnel: { yaw: [9, 10], pitch: [4, 8] },
  helix: { yaw: [8, 11], pitch: [4, 9] },
  hills: { yaw: [4, 13], pitch: [8, 8] },
  matrix: { yaw: [12, 9], pitch: [3, 11] },
  void: { yaw: [6, 15], pitch: [2, 12] },
};
const RUSH: Record<SectionKind, Swing> = {
  runway: { yaw: [3, 13], pitch: [0, 8] },
  bends: { yaw: [20, 10], pitch: [4, 8.5] },
  tunnel: { yaw: [14, 9], pitch: [7, 7.5] },
  helix: { yaw: [10, 10], pitch: [6, 9] },
  hills: { yaw: [6, 12], pitch: [14, 7.5] },
  matrix: { yaw: [17, 8], pitch: [5, 10] },
  void: { yaw: [8, 14], pitch: [3, 11] },
};
const COASTER: Record<SectionKind, Swing> = {
  runway: { yaw: [4, 12], pitch: [0, 8] },
  bends: { yaw: [26, 9.5], pitch: [5, 8] },
  tunnel: { yaw: [18, 8], pitch: [9, 7] },
  helix: { yaw: [8, 11], pitch: [5, 9] },
  hills: { yaw: [8, 11], pitch: [19, 7] },
  matrix: { yaw: [22, 7.5], pitch: [6, 9] },
  void: { yaw: [10, 13], pitch: [4, 11] },
};
const SWINGS: Record<RideMode, Record<SectionKind, Swing>> = { smooth: SMOOTH, rush: RUSH, coaster: COASTER };
const DROP: Record<RideMode, number> = { smooth: 6, rush: 11, coaster: 15 };
const DROP_SECONDS = 4;
const ROLL_SECONDS = 9; // one barrel roll
const LEAN = 35 * DEG; // how far 'rush' leans each way through a corkscrew
const LEAN_SECONDS = 10;

export class Ride {
  readonly speed: number;
  readonly sections: Section[];
  readonly mode: RideMode;
  /** Height of the ground plane, safely under the lowest track. */
  readonly groundY: number;
  readonly startS: number;
  readonly endS: number;
  private readonly lastT: number;
  private readonly pos: Float64Array;
  private readonly quat: Float32Array;
  private readonly n: number;
  private qa = new THREE.Quaternion();

  constructor(opts: { speed: number; end: number; stageStarts: number[]; archetype: TrackArchetype; mode: RideMode }) {
    this.speed = opts.speed;
    this.mode = opts.mode;
    this.lastT = opts.end + 1.5;
    const set = SET_PIECE[opts.archetype];
    const kinds: SectionKind[] = ['runway', 'bends', set, 'void', set];
    this.sections = opts.stageStarts.map((t0, i) => ({ kind: kinds[i], stage: i + 1, t0, t1: opts.stageStarts[i + 1] ?? this.lastT }));

    this.startS = this.travel(-LAUNCH) - BEHIND;
    this.endS = this.lastT * this.speed + RUN_OUT * this.speed + AHEAD;
    this.n = Math.ceil((this.endS - this.startS) / STEP) + 2;
    this.pos = new Float64Array(this.n * 3);
    this.quat = new Float32Array(this.n * 4);

    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    const q = new THREE.Quaternion();
    const head = new THREE.Vector3(0, HEAD_UP, 0), v = new THREE.Vector3();
    let low = 0;
    for (let i = 0; i < this.n; i++) {
      const t = (this.startS + i * STEP) / this.speed;
      const [yaw, pitch, roll] = this.angles(t);
      q.setFromEuler(e.set(pitch, yaw, roll));
      // The path is the rider's head; the track hangs below it, so a roll swings the track.
      v.set(0, -HEAD_UP, 0).applyQuaternion(q).add(head);
      this.pos.set([v.x, v.y, v.z], i * 3);
      this.quat.set([q.x, q.y, q.z, q.w], i * 4);
      low = Math.min(low, v.y);
      head.add(v.set(0, 0, -STEP).applyQuaternion(q));
    }
    this.groundY = low - 7;
  }

  /** Heading, slope and bank at song time `t`, in radians. */
  private angles(t: number): [number, number, number] {
    const table = SWINGS[this.mode];
    let yaw = 0, pitch = 0, yawRate = 0, roll = 0;
    for (const s of this.sections) {
      if (t < s.t0 || t > s.t1) continue;
      const len = s.t1 - s.t0, u = t - s.t0;
      // Each section starts and ends straight and level, so any two can meet.
      const edge = Math.min(3, len / 3);
      const w = ease(u / edge) * ease((len - u) / edge);
      const sw = table[s.kind];
      const flip = s.stage % 2 ? 1 : -1;
      const a = (Math.PI * 2) / sw.yaw[1];
      yaw = flip * sw.yaw[0] * DEG * Math.sin(u * a) * w;
      yawRate = flip * sw.yaw[0] * DEG * a * Math.cos(u * a) * w;
      // Slope dips first: after a crest the only way is down.
      pitch = -sw.pitch[0] * DEG * Math.sin((u * Math.PI * 2) / sw.pitch[1]) * w;
      if (this.mode === 'rush') {
        roll = s.kind === 'helix'
          ? flip * LEAN * Math.sin((u * Math.PI * 2) / LEAN_SECONDS) * w
          : Math.max(-0.2, Math.min(0.2, yawRate * 0.6));
      } else if (this.mode === 'coaster') {
        roll = Math.max(-0.3, Math.min(0.3, yawRate * 0.7));
        if (s.kind === 'helix') {
          const turns = Math.floor((len - 2) / ROLL_SECONDS);
          roll = turns > 0 ? flip * turns * Math.PI * 2 * rollEase((u - 1) / (len - 2)) : roll;
        }
      }
    }
    // Climb into stages 3 and 5, crest on the drop, fall away after it.
    for (const s of this.sections) {
      if (s.stage !== 3 && s.stage !== 5) continue;
      const k = (t - s.t0) / DROP_SECONDS;
      if (Math.abs(k) < 1) pitch += -DROP[this.mode] * DEG * Math.sin(k * Math.PI) * Math.cos((k * Math.PI) / 2);
    }
    return [yaw, pitch, roll];
  }

  /** Distance travelled at song time `t`: pulls away from rest, holds speed, coasts to a stop. */
  travel(t: number): number {
    if (t < 0) {
      const u = Math.max(t, -LAUNCH);
      return this.speed * (u + (u * u) / (2 * LAUNCH));
    }
    if (t <= this.lastT) return this.speed * t;
    return this.speed * (this.lastT + RUN_OUT * (1 - Math.exp(-(t - this.lastT) / RUN_OUT)));
  }

  /** Track frame at distance `s`: -z along the track, y up from it, x across the lanes. */
  frame(s: number, pos: THREE.Vector3, quat: THREE.Quaternion): void {
    const f = Math.max(0, Math.min(this.n - 1.001, (s - this.startS) / STEP));
    const i = Math.floor(f), k = f - i, p = this.pos, a = i * 3, b = a + 3;
    pos.set(p[a] + (p[b] - p[a]) * k, p[a + 1] + (p[b + 1] - p[a + 1]) * k, p[a + 2] + (p[b + 2] - p[a + 2]) * k);
    quat.fromArray(this.quat, i * 4).slerp(this.qa.fromArray(this.quat, i * 4 + 4), k);
  }

  sectionAt(s: number): Section {
    const t = s / this.speed;
    let out = this.sections[0];
    for (const sec of this.sections) if (t >= sec.t0) out = sec;
    return out;
  }
}

/** Constant-rate roll with soft ends: 0 at 0, 1 at 1. */
function rollEase(x: number): number {
  const k = Math.max(0, Math.min(1, x)), r = 0.15;
  const v = 1 / (1 - r);
  if (k < r) return (v * k * k) / (2 * r);
  if (k > 1 - r) return 1 - (v * (1 - k) * (1 - k)) / (2 * r);
  return v * (k - r / 2);
}
