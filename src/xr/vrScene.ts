// ═══════════════════════════════════════════════════════════════
//  PIM VR — the stage
//  Two spaces. `stage` is the rider's: its origin is the centre of the
//  strike line, x across the lanes, y up, -z ahead. Strike pads, deck,
//  panels and the player's hands live there. `world` holds the track,
//  the notes and everything beside it, and none of that ever moves:
//  each frame the whole world is placed around the rider from how far
//  along the course (vrRide.ts) the song has carried them.
//
//  Notes, hold ribbons, beat bars and scenery are instanced, so a dense
//  chart is still a few dozen draw calls on a Quest.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { VREngine, VRNoteState, Judgment, JudgeEvent } from './vrEngine';
import { holdLaneAt, isHold, releaseDir, requiredDir } from './vrEngine';
import { makeCanvasPanel, makeChevronTexture, makeJudgmentTexture, judgmentColors, type CanvasPanel } from './vrText';
import {
  makeBeamTexture, makeDeckTexture, makeFloorMaterial, makeGlowTexture, makeHoldTexture, makeLacquerMatcap, makeLaneMaterial,
  makePadTexture, makeRailMaterial, makeRaysMaterial, makeRingTexture, makeSkyMaterial, makeSlabTexture, makeStripTexture,
} from './vrLook';
import { Ride, type RideMode } from './vrRide';
import { SCENERY_VIEW, Scenery } from './vrScenery';
import type { LevelLook } from './vrColors';
import { distinctLanes } from './vrColors';
import type { Body, SliceEvent, SliceJudge } from './vrSlice';
import { SliceView } from './vrSliceView';
import { RecordView, type WaveNote } from './vrRecord';
import type { TrackArchetype } from '../pages/GamePlay/archetypes';

export const LANE_SPACING = 0.42;
export const LANE_HALF = 0.2;
/** Metres covered in one approach time: sets how fast the ride goes. */
export const APPROACH_DIST = 22;
/** How far ahead notes and track can be seen. They are already there; this is just sight. */
const VIEW = 46;

const MAX_NOTES = 180;
const MAX_BEADS = 900;
const MAX_BARS = 64;
const MAX_PARTICLES = 420;
const MAX_RINGS = 12;
const HOLD_STEP = 0.22; // metres of ribbon per hold segment
const CHUNK = 40; // metres of track per mesh

const DIR_ANGLE: Record<string, number> = {
  up: 0, 'up-right': -Math.PI / 4, right: -Math.PI / 2, 'down-right': (-3 * Math.PI) / 4,
  down: Math.PI, 'down-left': (3 * Math.PI) / 4, left: Math.PI / 2, 'up-left': Math.PI / 4,
};

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const WHITE = new THREE.Color(1, 1, 1);
const MINE_RED = new THREE.Color(0xff2a4d);
/** Additive glows can't use scene fog (it would add the fog colour), so they dim themselves. */
const distanceFade = (d: number) => 1 - THREE.MathUtils.smoothstep(d, VIEW * 0.35, VIEW);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Slice: notes fly at the body and hands cut them. Ride: strike pads on the track. */
export type PlayMode = 'slice' | 'ride';
/** In Slice the track drops to a road under the player, this far below the stage origin. */
const ROAD = 0.85;

export interface StageOptions {
  look: LevelLook;
  play: PlayMode;
  mode: RideMode;
  bpm: number;
  approach: number;
  archetype: TrackArchetype;
  stageStarts: number[];
  /** Song time when the last note ends. */
  end: number;
  /** Keeps a song's scenery the same every time. */
  seed: string;
  /** Shown under the cover on Slice's record. */
  title?: string;
  /** The chart, for the note waves Slice rides in on. */
  notes?: WaveNote[];
}

interface Particle { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; }
interface Callout { mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; born: number; lane: number; y: number; }

interface Ring { lane: number; born: number; power: number; }

export class VRStage {
  readonly scene = new THREE.Scene();
  readonly stage = new THREE.Group();
  readonly flatCamera: THREE.PerspectiveCamera;
  readonly hud: CanvasPanel;
  readonly lyrics: CanvasPanel;
  readonly results: CanvasPanel;
  readonly laneColors: THREE.Color[];
  readonly accent: THREE.Color;
  readonly light: THREE.Color;
  readonly background: THREE.Color;
  readonly speed: number;
  readonly textures: { glow: THREE.Texture; strip: THREE.Texture; ring: THREE.Texture; chevron: THREE.Texture; matcap: THREE.Texture };
  play: PlayMode;
  private slice: SliceView;
  /** Pads, strike line and posts: only Ride has them. */
  private strikeGear = new THREE.Group();
  mode: RideMode;
  ride: Ride;

  private opts: StageOptions;
  private notesBody: THREE.InstancedMesh;
  private notesTop: THREE.InstancedMesh;
  private chevrons: THREE.InstancedMesh;
  private mines: THREE.InstancedMesh;
  private beads: THREE.InstancedMesh;
  private bars: THREE.InstancedMesh;
  private strikeLines: THREE.InstancedMesh;
  private halos: THREE.InstancedMesh;
  private ringMesh: THREE.InstancedMesh;
  private rings: Ring[] = [];
  private nextRing = 0;
  private laneMat: THREE.ShaderMaterial;
  private skyMat: THREE.ShaderMaterial;
  private raysMat: THREE.ShaderMaterial;
  private floor: THREE.Mesh;
  private glowTex: THREE.CanvasTexture;
  private energy = 0;
  private railMat: THREE.ShaderMaterial;
  readonly world = new THREE.Group();
  /** Sky, stars and sun: turn with the world but never get closer. */
  private heavens = new THREE.Group();
  private deck = new THREE.Group();
  private chunks: { s0: number; s1: number; meshes: THREE.Mesh[] }[] = [];
  private scenery: Scenery | null = null;
  /** Slice's world: the record it rides to. */
  private record: RecordView | null = null;
  /** The poster sun and its rays: Ride's sky only. */
  private sunParts: THREE.Object3D[] = [];
  private slabTex: THREE.CanvasTexture;
  private matcap: THREE.CanvasTexture;
  /** Distance the rider has travelled. */
  private rider = 0;
  private up = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private riderQ = new THREE.Quaternion();
  private pads: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private padLevel = [0, 0, 0];
  private pillars: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private pillarLevel = [0, 0, 0];
  private particles: Particle[] = [];
  private particleGeo: THREE.BufferGeometry;
  private particlePts: THREE.Points;
  private particleColorIdx = new Uint8Array(MAX_PARTICLES);
  private callouts: Callout[] = [];
  private judgmentTex: Record<Judgment, THREE.CanvasTexture>;
  private visStart = 0;
  private dummy = new THREE.Object3D();
  private tmpV = new THREE.Vector3();
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpM = new THREE.Matrix4();
  private tmpC = new THREE.Color();
  private disposables: { dispose(): void }[] = [];

  constructor(opts: StageOptions) {
    this.opts = opts;
    this.mode = opts.mode;
    this.play = opts.play;
    const look = opts.look;
    // Lanes must read apart at a glance; too-alike cover colours are pushed apart.
    this.laneColors = distinctLanes(look.lanes).map((c) => new THREE.Color(c));
    this.accent = new THREE.Color(look.accent);
    this.light = new THREE.Color(look.light);
    this.background = new THREE.Color(look.background);
    this.speed = APPROACH_DIST / opts.approach;
    this.ride = this.makeRide();

    const bg = this.background;
    this.scene.background = bg;
    this.scene.fog = new THREE.Fog(bg, 18, SCENERY_VIEW);
    this.scene.add(this.stage);
    this.stage.add(this.world);
    this.world.add(this.heavens);

    this.flatCamera = new THREE.PerspectiveCamera(68, 16 / 9, 0.05, 220);

    this.glowTex = makeGlowTexture();
    const stripTex = makeStripTexture();
    const matcap = (this.matcap = makeLacquerMatcap());
    this.slabTex = makeSlabTexture(look.sleeve);
    this.stage.add(this.strikeGear);
    this.disposables.push(this.glowTex, stripTex, matcap, this.slabTex);
    const glow = (map: THREE.Texture, opacity = 1) => new THREE.MeshBasicMaterial({
      map, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
    });
    const flat = (w: number, d: number) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);

    this.laneMat = makeLaneMaterial(this.laneColors, bg, VIEW);
    this.railMat = makeRailMaterial(VIEW);
    this.skyMat = makeSkyMaterial(bg, this.laneColors[0], this.laneColors[2]);
    this.raysMat = makeRaysMaterial(this.laneColors[0], this.accent);
    this.disposables.push(this.laneMat, this.railMat, this.skyMat, this.raysMat);

    // Notes: lacquered piano keys with an ivory top. The lane-coloured line
    // through the middle is what meets the strike line when the note is due.
    this.halos = this.instanced(flat(0.66, 0.62), glow(this.glowTex, 0.6), MAX_NOTES + 48);
    this.notesBody = this.instanced(new RoundedBoxGeometry(0.34, 0.085, 0.21, 2, 0.026), new THREE.MeshMatcapMaterial({ matcap, toneMapped: false }), MAX_NOTES);
    this.notesTop = this.instanced(new RoundedBoxGeometry(0.29, 0.03, 0.165, 2, 0.014), new THREE.MeshMatcapMaterial({ matcap, toneMapped: false }), MAX_NOTES);
    this.strikeLines = this.instanced(new THREE.BoxGeometry(0.29, 0.004, 0.022), new THREE.MeshBasicMaterial({ toneMapped: false }), MAX_NOTES * 2);
    const chevTex = makeChevronTexture();
    this.chevrons = this.instanced(new THREE.PlaneGeometry(0.22, 0.22), new THREE.MeshBasicMaterial({ map: chevTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), MAX_NOTES);
    this.mines = this.instanced(new THREE.IcosahedronGeometry(0.11, 0), new THREE.MeshMatcapMaterial({ matcap, color: 0xff2a4d, flatShading: true, toneMapped: false }), 48);
    const holdTex = makeHoldTexture();
    const holdMat = new THREE.MeshBasicMaterial({ map: holdTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.beads = this.instanced(flat(1, 1), holdMat, MAX_BEADS);
    const barMat = glow(stripTex, 0.5);
    this.bars = this.instanced(flat(1, LANE_SPACING * 3).rotateY(Math.PI / 2), barMat, MAX_BARS);
    this.disposables.push(chevTex, holdTex);

    // Strike zone: a framed pad per lane, with the strike line through the
    // middle of them at z = 0, exactly where notes are judged.
    const padTex = makePadTexture(), beamTex = makeBeamTexture(), ringTex = makeRingTexture();
    this.disposables.push(padTex, beamTex, ringTex);
    for (let l = 0; l < 3; l++) {
      const pad = new THREE.Mesh(flat(LANE_HALF * 2, 0.3), glow(padTex, 0.5));
      pad.material.color.copy(this.laneColors[l]);
      pad.position.set(this.laneX(l), -0.032, 0);
      pad.renderOrder = 2;
      this.strikeGear.add(pad);
      this.pads.push(pad);
      this.disposables.push(pad.geometry, pad.material);

      const pillar = new THREE.Mesh(new THREE.PlaneGeometry(LANE_HALF * 2, 2.6).translate(0, 1.3, 0), glow(beamTex, 0));
      pillar.material.color.copy(this.laneColors[l]).lerp(WHITE, 0.15);
      pillar.position.set(this.laneX(l), -0.03, -0.02);
      this.strikeGear.add(pillar);
      this.pillars.push(pillar);
      this.disposables.push(pillar.geometry, pillar.material);
    }
    const lineGlow = new THREE.Mesh(flat(0.11, LANE_SPACING * 3.1).rotateY(Math.PI / 2), glow(stripTex, 0.85));
    lineGlow.material.color.copy(this.accent).lerp(this.light, 0.4);
    lineGlow.position.set(0, -0.03, 0);
    lineGlow.renderOrder = 3;
    const hitBar = new THREE.Mesh(new THREE.BoxGeometry(LANE_SPACING * 3.06, 0.005, 0.012), new THREE.MeshBasicMaterial({ color: this.light, toneMapped: false }));
    hitBar.position.set(0, -0.03, 0);
    this.strikeGear.add(lineGlow, hitBar);
    this.disposables.push(lineGlow.geometry, lineGlow.material, hitBar.geometry, hitBar.material);

    this.ringMesh = this.instanced(flat(0.5, 0.5), glow(ringTex), MAX_RINGS, this.stage);
    for (let i = 0; i < MAX_RINGS; i++) this.rings.push({ lane: 0, born: -99, power: 0 });

    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(190, 190).rotateX(-Math.PI / 2), makeFloorMaterial(this.accent));
    this.floor.frustumCulled = false;
    this.floor.renderOrder = -5;
    this.world.add(this.floor);
    this.disposables.push(this.floor.geometry, this.floor.material as THREE.Material);

    this.buildDeck();
    this.buildCourse();
    this.buildBackdrop(look.sleeve);
    this.dressWorld();

    // Particles
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3).fill(-999), 3));
    this.particleGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    const pMat = new THREE.PointsMaterial({ size: 0.055, map: this.glowTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    this.particlePts = new THREE.Points(this.particleGeo, pMat);
    this.particlePts.frustumCulled = false;
    this.stage.add(this.particlePts);
    this.disposables.push(this.particleGeo, pMat);
    for (let i = 0; i < MAX_PARTICLES; i++) this.particles.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1 });

    // Judgment call-outs
    const words = judgmentColors(look);
    this.judgmentTex = {
      'PERFECT+': makeJudgmentTexture('PERFECT+', words['PERFECT+']),
      PERFECT: makeJudgmentTexture('PERFECT', words['PERFECT']),
      GOOD: makeJudgmentTexture('GOOD', words['GOOD']),
      MISS: makeJudgmentTexture('MISS', words['MISS']),
    };
    Object.values(this.judgmentTex).forEach((t) => this.disposables.push(t));
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(0.48, 0.12),
        new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false }),
      );
      m.visible = false;
      this.stage.add(m);
      this.callouts.push({ mesh: m, born: -99, lane: 1, y: 0.3 });
      this.disposables.push(m.geometry, m.material);
    }

    // Floating panels
    this.hud = makeCanvasPanel(0.9, 0.42, 640);
    this.lyrics = makeCanvasPanel(3.8, 0.62, 400);
    this.lyrics.mesh.position.set(0, 1.0, -4.0);
    this.results = makeCanvasPanel(1.6, 1.0, 640);
    this.results.mesh.position.set(0, 0.75, -1.7);
    this.results.mesh.visible = false;
    for (const p of [this.hud, this.lyrics, this.results]) {
      p.mesh.material.fog = false;
      p.mesh.material.depthTest = false; // scenery passes behind the words, never through them
      p.mesh.renderOrder = 10;
      this.stage.add(p.mesh);
      this.disposables.push(p);
    }

    this.textures = { glow: this.glowTex, strip: stripTex, ring: ringTex, chevron: chevTex, matcap };
    this.slice = new SliceView(this, look.sleeve);
    this.disposables.push(this.slice);
    this.dress();
  }

  /** Show what the current way of playing uses, and clear the rest out of reach. */
  private dress() {
    const slicing = this.play === 'slice';
    this.slice.visible = slicing;
    this.strikeGear.visible = !slicing;
    // In Slice the score sits well outside a swinging arm.
    if (slicing) this.hud.mesh.position.set(-1.75, 0.75, -2.1);
    else this.hud.mesh.position.set(-1.2, 0.55, -1.1);
    this.hud.mesh.rotation.y = slicing ? 0.55 : 0.5;
    this.hud.mesh.scale.setScalar(slicing ? 1.25 : 1);
    this.lyrics.mesh.position.y = slicing ? 1.25 : 1.0;
  }

  setPlay(play: PlayMode) {
    if (play === this.play) return;
    this.play = play;
    this.dress();
    this.ride = this.makeRide();
    this.buildCourse();
  }

  /** See SliceStage.spot. */
  spot(x: number, y: number, d: number, pos: THREE.Vector3, quat: THREE.Quaternion): void {
    this.ride.frame(this.rider + d, pos, quat);
    pos.add(this.tmpV.set(x, y + ROAD, 0).applyQuaternion(quat));
  }

  onSlice(e: SliceEvent, judge: SliceJudge, t: number) {
    const miss = e.ev.judgment === 'MISS';
    this.slice.onEvent(e, t, judge.height(e.ev.ns));
    this.callout(e.ev.judgment, e.ev.lane, t, e.y + 0.24);
    if (!miss) this.burst(e.ev.ns.note.lane, e.kind === 'catch' ? 10 : e.ev.judgment === 'PERFECT+' ? 30 : 18, e);
  }

  /** The Slice half of `update`, called after it. */
  updateSlice(t: number, dt: number, engine: VREngine, judge: SliceJudge, bodies: Body[]) {
    this.slice.update(t, dt, engine, judge, bodies, this.rider);
  }

  // ── Geometry helpers ─────────────────────────────────────────────────────

  laneX(lane: number): number {
    return (lane - 1) * LANE_SPACING;
  }

  private makeRide(): Ride {
    const o = this.opts;
    return new Ride({ speed: this.speed, end: o.end, stageStarts: o.stageStarts, archetype: o.archetype, mode: this.play === 'slice' ? 'record' : this.mode, beat: this.beat });
  }

  /**
   * Stand `dummy` on the track at distance `s`, `lift` metres above it and
   * square to it. Leaves the track's up direction there in `this.up`.
   */
  private onTrack(lane: number, s: number, lift = 0): void {
    const { position, quaternion } = this.dummy;
    this.ride.frame(s, position, quaternion);
    this.up.set(0, 1, 0).applyQuaternion(quaternion);
    position.add(this.tmpV.set(this.laneX(lane), 0, 0).applyQuaternion(quaternion)).addScaledVector(this.up, lift);
  }

  private instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, parent: THREE.Object3D = this.world): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.count = 0;
    m.frustumCulled = false;
    parent.add(m);
    this.disposables.push(geo, mat);
    return m;
  }

  /** Lay the whole course: lanes and rails in stretches, then what stands beside them. */
  private buildCourse() {
    this.clearCourse();
    const ride = this.ride;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion(), p = new THREE.Vector3();
    const STEPS = CHUNK / 0.5;

    // Cross-section of the rails: [lane edge, half width, colour].
    const inner = this.accent.clone().lerp(WHITE, 0.6).multiplyScalar(0.3);
    const rails: [number, number, THREE.Color][] = [];
    for (const edge of [-0.5, 2.5]) {
      rails.push([edge, 0.17, this.accent.clone().multiplyScalar(0.75)], [edge, 0.03, this.accent.clone().multiplyScalar(1.6)]);
    }
    for (const edge of [0.5, 1.5]) rails.push([edge, 0.035, inner]);
    const lanes: [number, number, number][] = [0, 1, 2].map((l) => [l, 0.485 * LANE_SPACING, l]);

    for (let s0 = ride.startS; s0 < ride.endS; s0 += CHUNK) {
      const s1 = Math.min(s0 + CHUNK, ride.endS);
      // Vertices are stored relative to the stretch, so they stay exact on a long song.
      const origin = new THREE.Vector3();
      ride.frame(s0, origin, q);
      const strips = (list: [number, number, number | THREE.Color][], drop: number) => {
        const pos: number[] = [], info: number[] = [], col: number[] = [], idx: number[] = [];
        for (const [lane, half, tag] of list) {
          for (let i = 0; i <= STEPS; i++) {
            const s = s0 + ((s1 - s0) * i) / STEPS, k = pos.length / 3;
            ride.frame(s, p, q);
            a.set(this.laneX(lane) - half, drop, 0).applyQuaternion(q).add(p).sub(origin);
            b.set(this.laneX(lane) + half, drop, 0).applyQuaternion(q).add(p).sub(origin);
            pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
            const l = typeof tag === 'number' ? tag : 0;
            info.push(0, s, l, 1, s, l);
            if (typeof tag !== 'number') col.push(tag.r, tag.g, tag.b, tag.r, tag.g, tag.b);
            if (i < STEPS) idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('info', new THREE.Float32BufferAttribute(info, 3));
        if (col.length) g.setAttribute('tint', new THREE.Float32BufferAttribute(col, 3));
        g.setIndex(idx);
        return g;
      };
      const laneMesh = new THREE.Mesh(strips(lanes, -0.04), this.laneMat);
      laneMesh.renderOrder = -2;
      const railMesh = new THREE.Mesh(strips(rails, -0.034), this.railMat);
      railMesh.renderOrder = -1;
      const meshes = [laneMesh, railMesh];
      for (const m of meshes) {
        m.position.copy(origin);
        m.visible = false;
        this.world.add(m);
      }
      this.chunks.push({ s0, s1, meshes });
    }

    if (ride.record) {
      this.record = new RecordView(ride, {
        lanes: this.laneColors, accent: this.accent, light: this.light, background: this.background, sleeve: this.opts.look.sleeve, glow: this.glowTex,
      }, this.opts.title ?? '', this.opts.notes ?? []);
      this.world.add(this.record.group);
    } else {
      this.scenery = new Scenery(ride, {
        beat: this.beat, seed: this.opts.seed, lanes: this.laneColors, accent: this.accent, slabTex: this.slabTex, matcap: this.matcap, headroom: this.play === 'slice' ? 1.2 : 0,
      });
      this.world.add(this.scenery.group);
    }
    this.dressWorld();
  }

  private clearCourse() {
    for (const c of this.chunks) for (const m of c.meshes) { m.removeFromParent(); m.geometry.dispose(); }
    this.chunks = [];
    this.scenery?.dispose();
    this.scenery = null;
    this.record?.dispose();
    this.record = null;
  }

  /** The record replaces Ride's floor grid and poster sun, and is seen from much further off. */
  private dressWorld() {
    const onRecord = !!this.record;
    if (this.floor) this.floor.visible = !onRecord;
    for (const o of this.sunParts) o.visible = !onRecord;
    const far = onRecord ? 2000 : 220;
    if (this.flatCamera && this.flatCamera.far !== far) {
      this.flatCamera.far = far;
      this.flatCamera.updateProjectionMatrix();
    }
  }

  private get beat(): number {
    return 60 / Math.max(40, this.opts.bpm || 120);
  }

  setMode(mode: RideMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (this.play === 'slice') return; // Slice always rides smooth: nobody should swing hard while the floor tilts
    this.ride = this.makeRide();
    this.buildCourse();
  }

  /**
   * What the rider stands on, at real floor height. It is the one thing that
   * never moves against their body, which is what keeps the ride comfortable.
   */
  private buildDeck() {
    const tex = makeDeckTexture();
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.7).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, color: this.accent.clone().lerp(WHITE, 0.2), transparent: true, depthWrite: false, fog: false, toneMapped: false }),
    );
    plate.position.z = 0.55;
    plate.renderOrder = -4;
    const bar = new THREE.BoxGeometry(0.03, 1, 0.03);
    const barMat = new THREE.MeshBasicMaterial({ color: this.accent.clone().multiplyScalar(0.5), fog: false, toneMapped: false });
    this.deck.add(plate);
    for (const x of [-0.68, 0.68]) {
      const post = new THREE.Mesh(bar, barMat);
      post.position.set(x, 0.5, 0.02);
      post.name = 'post';
      this.deck.add(post);
    }
    this.stage.add(this.deck);
    this.disposables.push(tex, plate.geometry, plate.material, bar, barMat);
  }

  private buildBackdrop(sleeve: HTMLCanvasElement | null) {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 32, 20), this.skyMat);
    sky.renderOrder = -10;
    this.heavens.add(sky);
    this.disposables.push(sky.geometry);

    // Faint stars, a few of them tinted from the cover.
    const N = 700;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 95 + Math.random() * 45;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.8 + 1; // above the horizon: never over the record
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      const k = Math.pow(Math.random(), 3) * 0.9 + 0.1;
      this.tmpC.copy(WHITE);
      if (i % 4 === 0) this.tmpC.lerp(this.laneColors[(i / 4) % 3], 0.7);
      col.set([this.tmpC.r * k, this.tmpC.g * k, this.tmpC.b * k], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({ size: 0.75, map: this.glowTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    const stars = new THREE.Points(g, m);
    stars.renderOrder = -9;
    this.heavens.add(stars);
    this.disposables.push(g, m);

    // The song's cover hangs on the horizon like a sun the ride is heading for, on a poster sunburst.
    const SUN = new THREE.Vector3(0, 30, -105);
    const rays = new THREE.Mesh(new THREE.PlaneGeometry(116, 116), this.raysMat);
    rays.position.copy(SUN).setZ(SUN.z - 2);
    rays.renderOrder = -8;
    this.heavens.add(rays);
    this.sunParts.push(rays);
    this.disposables.push(rays.geometry);

    if (sleeve) {
      const tex = new THREE.CanvasTexture(sleeve);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(13, 72),
        new THREE.MeshBasicMaterial({ map: tex, color: 0xd8d8d8, transparent: true, fog: false, depthWrite: false, toneMapped: false }),
      );
      disc.position.copy(SUN);
      disc.renderOrder = -7;
      const rim = new THREE.Mesh(
        new THREE.RingGeometry(13, 13.45, 96),
        new THREE.MeshBasicMaterial({ color: this.accent, transparent: true, fog: false, depthWrite: false, toneMapped: false }),
      );
      rim.position.copy(SUN);
      rim.renderOrder = -6;
      this.heavens.add(disc, rim);
      this.sunParts.push(disc, rim);
      this.disposables.push(tex, disc.geometry, disc.material, rim.geometry, rim.material);
    }
  }

  // ── Effects ──────────────────────────────────────────────────────────────

  /** A strike reached a lane (hit or not): pulse its pad. */
  flashLane(lane: number, level = 0.55) {
    this.padLevel[lane] = Math.max(this.padLevel[lane], level);
  }

  onJudge(ev: JudgeEvent, t: number) {
    const lane = ev.lane;
    if (ev.judgment === 'MISS') {
      this.callout('MISS', lane, t);
      return;
    }
    this.flashLane(lane, 1);
    if (ev.judgment === 'PERFECT+' || ev.judgment === 'PERFECT') this.pillarLevel[lane] = ev.judgment === 'PERFECT+' ? 1 : 0.6;
    this.burst(lane, ev.judgment === 'PERFECT+' ? 34 : ev.judgment === 'PERFECT' ? 24 : 12);
    const ring = this.rings[this.nextRing++ % MAX_RINGS];
    ring.lane = lane;
    ring.born = t;
    ring.power = ev.judgment === 'PERFECT+' ? 1 : ev.judgment === 'PERFECT' ? 0.7 : 0.4;
    this.callout(ev.judgment, lane, t);
  }

  onMiss(ns: VRNoteState, t: number, y?: number) {
    this.callout('MISS', ns.note.lane, t, y);
  }

  private callout(j: Judgment, lane: number, t: number, y = 0.3) {
    let slot = this.callouts[0];
    for (const c of this.callouts) if (c.born < slot.born) slot = c;
    slot.born = t;
    slot.lane = lane;
    slot.y = y;
    slot.mesh.material.map = this.judgmentTex[j];
    slot.mesh.material.needsUpdate = true;
    slot.mesh.visible = true;
  }

  private burst(lane: number, n: number, at?: { x: number; y: number; dx: number; dy: number }) {
    let spawned = 0;
    for (let i = 0; i < MAX_PARTICLES && spawned < n; i++) {
      const p = this.particles[i];
      if (p.life > 0) continue;
      const th = Math.random() * Math.PI * 2;
      const sp = 0.8 + Math.random() * 2.2;
      p.x = this.laneX(lane) + (Math.random() - 0.5) * 0.2;
      p.y = 0.04;
      p.z = 0;
      p.vx = Math.cos(th) * sp * 0.6;
      p.vy = 1.2 + Math.random() * 2.4;
      p.vz = Math.sin(th) * sp * 0.35 + 0.5; // struck things fall behind
      if (at) {
        p.x = at.x + (Math.random() - 0.5) * 0.16;
        p.y = at.y + (Math.random() - 0.5) * 0.12;
        p.vx = Math.cos(th) * sp * 0.5 + at.dx * 2;
        p.vy = Math.sin(th) * sp * 0.5 + at.dy * 2 + 0.6;
        p.vz = -0.4 - Math.random();
      }
      p.max = p.life = 0.35 + Math.random() * 0.35;
      this.particleColorIdx[i] = lane;
      spawned++;
    }
  }

  // ── Per-frame update ─────────────────────────────────────────────────────

  update(t: number, dt: number, engine: VREngine, heldLanes: boolean[]) {
    const rider = (this.rider = this.ride.travel(t));
    this.placeWorld();
    const D = VIEW;
    const speed = this.speed;
    const notes = engine.notes;
    const dummy = this.dummy;

    const slicing = this.play === 'slice';
    while (!slicing && this.visStart < notes.length) {
      const n = notes[this.visStart];
      const end = n.note.time + (n.note.holdDuration ?? 0);
      if (end * speed - rider < -2) this.visStart++;
      else break;
    }

    let nb = 0, nc = 0, nm = 0, nbead = 0, nline = 0, nhalo = 0;
    for (let i = this.visStart; i < notes.length && !slicing; i++) {
      const ns = notes[i];
      const n = ns.note;
      const d = n.time * speed - rider;
      if (d > D) break;
      const lane = n.lane;
      const laneColor = this.laneColors[lane];
      const hold = isHold(n);

      // Hold ribbon: from the head (pinned to the hit line while held) to the tail.
      if (hold && !ns.holdDone && !(ns.hit && !ns.holdActive && !ns.holdBroken)) {
        const dEnd = Math.min(D, (n.time + (n.holdDuration ?? 0)) * speed - rider);
        const dStart = ns.holdActive ? 0 : d;
        if (dEnd > dStart) {
          const bright = ns.holdActive ? 0.85 + 0.15 * Math.sin(t * 30) : ns.holdBroken || ns.missed ? 0.18 : 0.55;
          this.tmpC.copy(laneColor).multiplyScalar(bright);
          const laneAt = (at: number) => holdLaneAt(n, clamp01(((at + rider) / speed - n.time) / (n.holdDuration ?? 1)));
          let from = Math.max(dStart, -1);
          this.onTrack(laneAt(from), rider + from, -0.022);
          this.tmpA.copy(dummy.position);
          while (from < dEnd && nbead < MAX_BEADS) {
            const to = Math.min(dEnd, from + HOLD_STEP);
            this.onTrack(laneAt(to), rider + to, -0.022);
            this.tmpB.copy(dummy.position);
            this.beads.setMatrixAt(nbead, this.segment(this.tmpA, this.tmpB));
            this.beads.setColorAt(nbead, this.tmpC);
            nbead++;
            from = to;
            this.tmpA.copy(this.tmpB);
          }
          // Cap the tail so the moment to let go reads from a distance.
          if (dEnd < D) {
            this.onTrack(laneAt(dEnd), rider + dEnd);
            dummy.scale.set(0.8, 1, 1.4);
            dummy.updateMatrix();
            this.strikeLines.setMatrixAt(nline, dummy.matrix);
            this.strikeLines.setColorAt(nline++, this.tmpC.copy(laneColor).lerp(WHITE, 0.6).multiplyScalar(ns.holdBroken || ns.missed ? 0.25 : 1));
          }
        }
        // A hold-swipe shows its arrow at the tail, where the swipe is judged.
        const rel = releaseDir(n);
        const dTail = (n.time + (n.holdDuration ?? 0)) * speed - rider;
        if (rel && dTail > -0.3 && dTail < D && nc < MAX_NOTES) this.placeChevron(nc++, lane, Math.max(0, dTail), rel, ns.holdBroken || ns.missed ? 0.25 : 1);
      }

      // Head
      let headD = d;
      // Far keys open up as they come into sight rather than popping in.
      let scale = Math.min(1, Math.max(0.01, (D - d) / 5));
      let lift = 0;
      if (ns.hit) {
        if (ns.holdActive) headD = 0;
        else {
          const age = t - (ns.hitAt ?? t);
          if (age > 0.12) continue;
          const k = age / 0.12;
          headD = 0;
          scale = 1 + k * 0.7;
          lift = k * 0.12;
        }
      } else if (d < -1.4) continue;

      this.onTrack(ns.holdActive ? holdLaneAt(n, clamp01((t - n.time) / (n.holdDuration ?? 1))) : lane, rider + headD, lift);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();

      if (ns.isMine) {
        if (nm < 48) {
          this.halo(nhalo++, MINE_RED, 0.7 + 0.3 * Math.sin(t * 9), headD);
          dummy.rotation.set(t * 3, t * 2, 0);
          dummy.updateMatrix();
          this.mines.setMatrixAt(nm++, dummy.matrix);
        }
        continue;
      }

      const dim = ns.missed ? 0.25 : 1;
      if (!ns.missed) this.halo(nhalo++, laneColor, ns.holdActive ? 1.3 : n.type === 'accent' ? 1.2 : 0.8, headD);
      dummy.updateMatrix();
      this.tmpC.copy(laneColor).multiplyScalar(dim);
      this.notesBody.setMatrixAt(nb, dummy.matrix);
      this.notesBody.setColorAt(nb, this.tmpC);
      dummy.position.addScaledVector(this.up, 0.036 * scale);
      dummy.updateMatrix();
      this.notesTop.setMatrixAt(nb, dummy.matrix);
      this.tmpC.copy(this.light);
      if (n.type === 'accent') this.tmpC.lerp(this.accent, 0.55);
      this.notesTop.setColorAt(nb, this.tmpC.multiplyScalar(dim));
      dummy.position.addScaledVector(this.up, 0.016 * scale);
      dummy.updateMatrix();
      this.strikeLines.setMatrixAt(nline, dummy.matrix);
      this.strikeLines.setColorAt(nline++, this.tmpC.copy(laneColor).multiplyScalar(0.8 * dim));
      nb++;

      const dir = requiredDir(n);
      if (dir && !ns.hit && nc < MAX_NOTES) this.placeChevron(nc++, lane, headD, dir, dim);
      if (nb >= MAX_NOTES) break;
    }
    this.commit(this.notesBody, nb);
    this.commit(this.notesTop, nb);
    this.commit(this.chevrons, nc);
    this.commit(this.mines, nm);
    this.commit(this.beads, nbead);
    this.commit(this.strikeLines, nline);
    this.commit(this.halos, nhalo);

    // Beat bars are painted across the track; the rider crosses one per beat.
    const beat = this.beat;
    let nbar = 0;
    for (let k = Math.max(0, Math.ceil((rider - 1) / speed / beat)); nbar < MAX_BARS; k++) {
      const s = k * beat * speed, d = s - rider;
      if (d > D) break;
      this.onTrack(1, s, -0.036);
      const down = k % 4 === 0;
      dummy.scale.set(1, 1, down ? 0.14 : 0.07);
      dummy.updateMatrix();
      this.bars.setMatrixAt(nbar, dummy.matrix);
      this.bars.setColorAt(nbar++, this.tmpC.copy(this.accent).multiplyScalar((down ? 1 : 0.45) * distanceFade(d)));
    }
    this.commit(this.bars, nbar);

    // The room breathes with the beat, a little more as the combo grows.
    const phase = t > 0 ? (t / beat) % 1 : 1;
    const pulse = Math.exp(-phase * 4);
    this.energy += (Math.min(1, engine.stats.combo / 50) - this.energy) * Math.min(1, dt * 3);
    this.laneMat.uniforms.uPulse.value = pulse;
    this.laneMat.uniforms.uEnergy.value = this.energy;
    this.skyMat.uniforms.uPulse.value = pulse * (0.4 + 0.6 * this.energy);
    this.raysMat.uniforms.uPulse.value = pulse * (0.3 + 0.7 * this.energy);
    this.raysMat.uniforms.uTime.value += dt;
    // The record plays once the last note is done.
    this.record?.update(this.ride, rider, ROAD + 1.55, pulse * (0.4 + 0.6 * this.energy), clamp01((t - this.opts.end - 0.4) / 2.6), dt);

    // Shockwaves
    let nring = 0;
    for (const ring of this.rings) {
      const k = (t - ring.born) / 0.38;
      if (k < 0 || k >= 1) continue;
      dummy.position.set(this.laneX(ring.lane), -0.025, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(0.5 + (1 - (1 - k) * (1 - k)) * (0.45 + ring.power * 0.5));
      dummy.updateMatrix();
      this.ringMesh.setMatrixAt(nring, dummy.matrix);
      this.ringMesh.setColorAt(nring++, this.tmpC.copy(this.laneColors[ring.lane]).lerp(WHITE, 0.3).multiplyScalar((1 - k) * (0.4 + 0.6 * ring.power)));
    }
    this.commit(this.ringMesh, nring);

    // Pads, pillars
    const levels = this.laneMat.uniforms.uLevels.value as THREE.Vector3;
    for (let l = 0; l < 3; l++) {
      if (heldLanes[l]) this.padLevel[l] = Math.max(this.padLevel[l], 0.5);
      this.pads[l].material.opacity = 0.42 + this.padLevel[l] * 0.58;
      levels.setComponent(l, Math.min(1, this.padLevel[l]));
      this.padLevel[l] = Math.max(0, this.padLevel[l] - dt * 4);
      this.pillars[l].material.opacity = this.pillarLevel[l] * 0.8;
      this.pillars[l].visible = this.pillarLevel[l] > 0.01;
      this.pillars[l].scale.y = 0.5 + this.pillarLevel[l] * 0.5;
      this.pillarLevel[l] = Math.max(0, this.pillarLevel[l] - dt * 3);
    }

    // Particles
    const pos = this.particleGeo.getAttribute('position') as THREE.BufferAttribute;
    const col = this.particleGeo.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (p.life <= 0) { pos.setXYZ(i, 0, -999, 0); continue; }
      p.life -= dt;
      p.vy -= 6 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      pos.setXYZ(i, p.x, p.y, p.z);
      const c = this.laneColors[this.particleColorIdx[i]];
      const f = Math.max(0, p.life / p.max);
      col.setXYZ(i, c.r * f + f * 0.4, c.g * f + f * 0.4, c.b * f + f * 0.4);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;

    // Call-outs rise and fade
    for (const c of this.callouts) {
      if (!c.mesh.visible) continue;
      const age = t - c.born;
      if (age > 0.55 || age < 0) { c.mesh.visible = false; continue; }
      c.mesh.position.set(this.laneX(c.lane), c.y + age * 0.35, this.play === 'slice' ? -0.5 : 0.05);
      c.mesh.material.opacity = 1 - age / 0.55;
      const s = age < 0.06 ? 0.7 + (age / 0.06) * 0.3 : 1;
      c.mesh.scale.setScalar(s);
    }
  }

  /** Put the world where the rider sees it from: the inverse of their place on the course. */
  private placeWorld() {
    const s = this.rider, world = this.world, p = this.tmpA, q = this.riderQ;
    this.ride.frame(s, p, q);
    this.heavens.position.copy(p);
    this.floor.position.set(p.x, this.ride.groundY, p.z);
    ((this.floor.material as THREE.ShaderMaterial).uniforms.uOffset.value as THREE.Vector2).set(p.x % 40, p.z % 40);
    world.quaternion.copy(q).invert();
    world.position.copy(p).applyQuaternion(world.quaternion).negate();
    if (this.play === 'slice') world.position.y -= ROAD;

    this.laneMat.uniforms.uRider.value = s;
    this.railMat.uniforms.uRider.value = s;
    for (const c of this.chunks) {
      const on = c.s1 > s - 1 && c.s0 < s + VIEW;
      for (const m of c.meshes) m.visible = on;
    }
    this.scenery?.update(s);
    this.deck.position.y = 0.01 - this.stage.position.y;
    this.deck.scale.y = Math.max(0.3, this.stage.position.y - 0.05);
    for (const c of this.deck.children) if (c.name === 'post') c.visible = this.play === 'ride';
  }

  /** Light a key throws on the track under it. `dummy` already holds the key's place. */
  private halo(i: number, color: THREE.Color, power: number, d: number) {
    const dummy = this.dummy;
    dummy.position.addScaledVector(this.up, -0.03);
    dummy.updateMatrix();
    this.halos.setMatrixAt(i, dummy.matrix);
    this.halos.setColorAt(i, this.tmpC.copy(color).multiplyScalar(power * distanceFade(d) * (2 - dummy.scale.x)));
    dummy.position.addScaledVector(this.up, 0.03);
  }

  /** Matrix that stretches a unit quad from `a` to `b`, sheared so neighbours meet with no gap. */
  private segment(a: THREE.Vector3, b: THREE.Vector3): THREE.Matrix4 {
    const side = this.tmpV.set(0.22, 0, 0).applyQuaternion(this.dummy.quaternion), up = this.up;
    return this.tmpM.set(
      side.x, up.x, a.x - b.x, (a.x + b.x) / 2,
      side.y, up.y, a.y - b.y, (a.y + b.y) / 2,
      side.z, up.z, a.z - b.z, (a.z + b.z) / 2,
      0, 0, 0, 1,
    );
  }

  /** Stand an arrow card up off the track. */
  private placeChevron(i: number, lane: number, d: number, dir: string, dim: number) {
    const dummy = this.dummy;
    this.onTrack(lane, this.rider + d, 0.17);
    dummy.quaternion.multiply(this.tmpQ.setFromAxisAngle(Z_AXIS, DIR_ANGLE[dir] ?? 0));
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    this.chevrons.setMatrixAt(i, dummy.matrix);
    this.tmpC.copy(this.laneColors[lane]).lerp(WHITE, 0.55).multiplyScalar(dim);
    this.chevrons.setColorAt(i, this.tmpC);
  }

  private commit(m: THREE.InstancedMesh, n: number, colors = true) {
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (colors && m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  /** Rewind the visual window (replay). */
  reset() {
    this.visStart = 0;
    this.slice.reset();
    for (const p of this.particles) p.life = 0;
    for (const c of this.callouts) c.mesh.visible = false;
    for (const ring of this.rings) ring.born = -99;
    this.padLevel = [0, 0, 0];
    this.pillarLevel = [0, 0, 0];
    this.energy = 0;
  }

  dispose() {
    this.clearCourse();
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }
}
