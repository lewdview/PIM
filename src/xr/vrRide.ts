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
//  - 'record' (Slice's world) keeps the horizon level and never turns
//    faster than RECORD_TURN once it is circling
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import type { TrackArchetype } from '../pages/GamePlay/archetypes';

export const RIDE_MODES = ['smooth', 'rush', 'coaster'] as const;
export type RideMode = (typeof RIDE_MODES)[number];
export type SectionKind = 'runway' | 'bends' | 'tunnel' | 'helix' | 'hills' | 'matrix' | 'void';

/** Where the record lies, in course coordinates. */
export interface RecordPlan {
  x: number;
  z: number;
  /** Height of the vinyl: the track runs on it once it has landed. */
  y: number;
  outer: number;
  label: number;
  /** Groove the rider has reached when the course ends. */
  inner: number;
  crestS: number;
  landS: number;
  /** Where stage 3 switches routes, or null when it comes too late to ride one. */
  forkS: number | null;
  route: RecordRoute;
}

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
  readonly mode: RideMode | 'record';
  readonly record: RecordPlan | null = null;
  /** Height of the ground plane, safely under the lowest track. */
  readonly groundY: number;
  readonly startS: number;
  readonly endS: number;
  readonly lastT: number;
  private readonly pos: Float64Array;
  private readonly quat: Float32Array;
  readonly n: number;
  private qa = new THREE.Quaternion();

  constructor(opts: { speed: number; end: number; stageStarts: number[]; archetype: TrackArchetype; mode: RideMode | 'record'; beat?: number }) {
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

    if (opts.mode === 'record') {
      this.record = layRecord(this, opts.stageStarts[2], opts.stageStarts[4], opts.archetype, opts.beat ?? 0.5, this.pos, this.quat);
      this.groundY = this.record.y - 3;
      return;
    }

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

// ── The record ────────────────────────────────────────────────────────────
//  Slice rides toward a record the size of a stadium, with the song's cover
//  on its label. Until stage 5 the track rides the note waves, always
//  descending and weaving so the record keeps swinging into view ahead. On
//  stage 5's drop it crests, drops onto the vinyl and follows the groove
//  in toward the label, reaching it as the song ends.

/** Fastest the groove turns the rider, radians a second: the record is sized from it. */
export const RECORD_TURN = 8 * DEG;
const CREST_TURN = 30 * DEG; // the closest the approach heads at the record before the drop
const DROP_TIME = 4.5; // seconds from the crest down onto the vinyl
const BLEND = 2; // seconds either side of the drop the heading takes to settle into the groove
const RIM_GAP = 4; // metres outside the rim at the crest

/**
 * Ways down to the record. The ride takes 'cruise' until stage 3, then
 * switches onto the one the song's archetype picks; the others hang in the
 * sky as ghosts from the fork to the crest. Every weave stays under 8°/s.
 */
export type RecordRoute = 'cruise' | 'dive' | 'hills' | 'straight' | 'braid';
interface RouteShape { swing: number; period: number; wave: number; stretch: number; }
const ROUTES: Record<RecordRoute, RouteShape> = {
  cruise: { swing: 35 * DEG, period: 30, wave: 1, stretch: 1 },
  dive: { swing: 18 * DEG, period: 18, wave: 1.1, stretch: 1 },
  hills: { swing: 20 * DEG, period: 36, wave: 1.8, stretch: 1.6 },
  straight: { swing: 6 * DEG, period: 40, wave: 0.6, stretch: 1 },
  braid: { swing: 24 * DEG, period: 24, wave: 1, stretch: 1 },
};
export const STAGE3_ROUTE: Record<TrackArchetype, RecordRoute> = {
  corkscrew_slide: 'dive',
  wave_coaster: 'hills',
  horizontal_drift: 'hills',
  cyber_tunnel: 'straight',
  radial_orbit: 'straight',
  matrix_split: 'braid',
};
export const GHOST_ROUTES: RecordRoute[] = ['dive', 'hills', 'straight', 'braid'];
const SWITCH = 9; // seconds the switch at stage 3 takes: slow enough that easing off a big weave never turns hard

function layRecord(ride: Ride, stage3: number, stage5: number, archetype: TrackArchetype, beat: number, pos: Float64Array, quat: Float32Array): RecordPlan {
  const v = ride.speed, n = ride.n, S0 = ride.startS;
  const inner = v / RECORD_TURN;
  const outer = inner / 0.46;
  const label = outer * 0.34;
  const last = ride.lastT;
  const fit = Number.isFinite(stage5) ? stage5 : last * 0.8;
  const tCrest = Math.max(Math.min(8, last * 0.4), Math.min(Math.max(fit, last - 90), last - 24));
  const crestS = tCrest * v, landS = crestS + DROP_TIME * v;
  const reach = outer + RIM_GAP;
  const approach = crestS - S0;
  const far = reach + Math.min(0.8 * approach, 1100);
  const at = (i: number) => S0 + i * STEP;

  // Stage 3 forks the route, if it comes early enough to ride one before the crest.
  const route = STAGE3_ROUTE[archetype] ?? 'straight';
  const forkS = Number.isFinite(stage3) && stage3 * v < crestS - 16 * v ? stage3 * v : null;
  const mix = (s: number) => (forkS === null ? 0 : ease((s - forkS) / (SWITCH * v)));
  const shape = (s: number, key: keyof RouteShape) => ROUTES.cruise[key] + (ROUTES[route][key] - ROUTES.cruise[key]) * mix(s);
  // Weave and wave phases are summed along the track so a change of period never jumps.
  // The weave is counted back from the crest, where it is always at its most inward.
  const weavePh = new Float64Array(n), wavePh = new Float64Array(n);
  const wave0 = Math.max(60, 8 * beat * v);
  for (let i = 1; i < n; i++) wavePh[i] = wavePh[i - 1] + (STEP / (wave0 * shape(at(i), 'stretch'))) * Math.PI * 2;
  const iCrest = Math.min(n - 1, Math.max(0, Math.round((crestS - S0) / STEP)));
  weavePh[iCrest] = -Math.PI / 2;
  for (let i = iCrest - 1; i >= 0; i--) weavePh[i] = weavePh[i + 1] - (STEP / (shape(at(i), 'period') * v)) * Math.PI * 2;

  // Steer by the angle between the heading and the line to the centre:
  // 0 heads straight at it, 90° circles it, and a constant angle a closes
  // in at cos(a) metres per metre.
  const steer = (i: number, s: number, mean: number, settle: number) => {
    const swing = Math.max(4 * DEG, Math.min(shape(s, 'swing'), mean - CREST_TURN));
    const a = s < crestS ? mean + swing * Math.sin(weavePh[i]) : mean - swing;
    const k = (s - (crestS - BLEND * v)) / ((DROP_TIME + 2 * BLEND) * v);
    return k <= 0 ? a : a + (settle - a) * ease(k);
  };
  const lay = (mean: number, settle: number, out: Float64Array | null) => {
    let x = far, z = 0, rCrest = far, rLand = far, closest = far;
    for (let i = 0; i < n; i++) {
      const s = at(i), r = Math.hypot(x, z);
      if (out) { out[i * 3] = x; out[i * 3 + 2] = z; }
      if (s <= crestS) { rCrest = r; closest = Math.min(closest, r); }
      if (s <= landS) rLand = r;
      const a = steer(i, s, mean, settle);
      const bx = -x / r, bz = -z / r;
      x += STEP * (bx * Math.cos(a) - bz * Math.sin(a));
      z += STEP * (bx * Math.sin(a) + bz * Math.cos(a));
    }
    return { rCrest, rLand, closest };
  };
  // The groove's angle closes from wherever the drop lands to `inner` by the end.
  const settleFor = (rLand: number) => Math.acos(Math.min(0.9, Math.max(0, (rLand - inner) / (ride.endS - landS))));
  let mean = 60 * DEG, settle = settleFor(outer * 0.85);
  for (let pass = 0; pass < 4; pass++) {
    let lo = 0, hi = 89 * DEG;
    for (let k = 0; k < 40; k++) {
      mean = (lo + hi) / 2;
      if (lay(mean, settle, null).rCrest > reach) hi = mean; else lo = mean;
    }
    settle = settleFor(lay(mean, settle, null).rLand);
  }
  lay(mean, settle, pos);

  // Heights: down from high above the record, over the waves, up onto the crest, down onto the vinyl.
  const dropLen = DROP_TIME * v;
  const crestH = Math.min(11, 0.16 * dropLen);
  const lowH = crestH * 0.55;
  const riseS = crestS - 3 * v;
  const topH = Math.min(90, lowH + 0.08 * Math.max(0, riseS - S0));
  const amp = (s: number) => {
    const t = s / v;
    let a = 0;
    for (const sec of ride.sections) {
      if (t < sec.t0 - 2 || t > sec.t1 + 2) continue;
      const w = ease((t - sec.t0 + 2) / 4) * ease((sec.t1 + 2 - t) / 4);
      a += [0.9, 1.2, 1.5, 1.0, 1.2][sec.stage - 1] * w; // neighbours' weights add up to 1
    }
    return a * shape(s, 'wave') * ease((s - S0) / wave0) * ease((riseS - wave0 * 0.25 - s) / wave0);
  };
  for (let i = 0; i < n; i++) {
    const s = at(i);
    let y = 0;
    if (s < riseS) y = lowH + (topH - lowH) * (1 - ease((s - S0) / (riseS - S0))) + amp(s) * Math.sin(wavePh[i]);
    else if (s < crestS) y = lowH + (crestH - lowH) * ease((s - riseS) / (crestS - riseS));
    else if (s < landS) y = crestH * (1 - ease((s - crestS) / dropLen));
    pos[i * 3 + 1] = y;
  }

  // Facing: along the track, horizon level.
  const f = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), m = new THREE.Matrix4(), q = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3;
    f.set(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]).normalize();
    right.crossVectors(f, UP).normalize();
    up.crossVectors(right, f);
    q.setFromRotationMatrix(m.makeBasis(right, up, f.negate()));
    quat.set([q.x, q.y, q.z, q.w], i * 4);
  }
  return { x: 0, z: 0, y: 0, outer, label, inner, crestS, landS, forkS, route };
}
