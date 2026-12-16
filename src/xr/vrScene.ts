// ═══════════════════════════════════════════════════════════════
//  PIM VR — the stage
//  Everything lives in `stage` (a Group) whose origin is the centre of
//  the hit line: x across the lanes, y up, -z down the highway. The
//  page places the group in front of the player once the headset
//  reports a pose. Notes, hold ribbons and beat bars are instanced, so
//  a dense chart is still a handful of draw calls on a Quest.
//
//  Track shapes are the flat game's archetypes lifted into real 3D:
//  `pathPoint(lane, distance)` replaces projections.ts, so the
//  corkscrew is geometry you stand inside instead of a screen trick.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { VREngine, VRNoteState, Judgment, JudgeEvent } from './vrEngine';
import { holdLaneAt, isHold, releaseDir, requiredDir } from './vrEngine';
import { makeCanvasPanel, makeChevronTexture, makeJudgmentTexture, JUDGMENT_COLORS, type CanvasPanel } from './vrText';
import {
  makeBeamTexture, makeFloorMaterial, makeGlowTexture, makeHoldTexture, makeLacquerMatcap, makeLaneMaterial,
  makePadTexture, makeRaysMaterial, makeRingTexture, makeSkyMaterial, makeStripTexture,
} from './vrLook';

export type TrackMode = 'straight' | 'corkscrew';

export const LANE_SPACING = 0.42;
export const LANE_HALF = 0.2;
export const SPAWN_DIST = 22;

const MAX_NOTES = 180;
const MAX_BEADS = 900;
const MAX_BARS = 64;
const MAX_PARTICLES = 420;
const MAX_RINGS = 12;
const HOLD_STEP = 0.22; // metres of ribbon per hold segment
const CORKSCREW_RADIUS = 0.95;
const CORKSCREW_TWIST = 0.16; // radians per metre once past the flat run-in
const CORKSCREW_FLAT = 2.2; // metres of flat track before the hit line

const DIR_ANGLE: Record<string, number> = {
  up: 0, 'up-right': -Math.PI / 4, right: -Math.PI / 2, 'down-right': (-3 * Math.PI) / 4,
  down: Math.PI, 'down-left': (3 * Math.PI) / 4, left: Math.PI / 2, 'up-left': Math.PI / 4,
};

const WHITE = new THREE.Color(1, 1, 1);
const MINE_RED = new THREE.Color(0xff2a4d);
/** Additive glows can't use scene fog (it would add the fog colour), so they dim themselves. */
const distanceFade = (d: number) => 1 - THREE.MathUtils.smoothstep(d, SPAWN_DIST * 0.42, SPAWN_DIST);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export interface StageOptions {
  laneColors: [string, string, string];
  accent: string;
  background: string;
  coverUrl?: string | null;
  track: TrackMode;
  bpm: number;
  approach: number;
}

interface Particle { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; }
interface Callout { mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; born: number; lane: number; }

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
  readonly speed: number;
  track: TrackMode;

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
  private stripTex: THREE.CanvasTexture;
  private glowTex: THREE.CanvasTexture;
  private energy = 0;
  private trackGroup = new THREE.Group();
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
  private disposed = false;
  private disposables: { dispose(): void }[] = [];

  constructor(opts: StageOptions) {
    this.opts = opts;
    this.track = opts.track;
    this.laneColors = opts.laneColors.map((c) => new THREE.Color(c));
    this.accent = new THREE.Color(opts.accent);
    this.speed = SPAWN_DIST / opts.approach;

    const bg = new THREE.Color(opts.background);
    this.scene.background = bg;
    this.scene.fog = new THREE.Fog(bg, SPAWN_DIST * 0.42, SPAWN_DIST + 1.5);
    this.scene.add(this.stage);

    this.flatCamera = new THREE.PerspectiveCamera(68, 16 / 9, 0.05, 80);

    this.glowTex = makeGlowTexture();
    this.stripTex = makeStripTexture();
    const matcap = makeLacquerMatcap();
    this.disposables.push(this.glowTex, this.stripTex, matcap);
    const glow = (map: THREE.Texture, opacity = 1) => new THREE.MeshBasicMaterial({
      map, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
    });
    const flat = (w: number, d: number) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);

    this.laneMat = makeLaneMaterial(this.laneColors, bg, SPAWN_DIST);
    this.skyMat = makeSkyMaterial(bg, this.laneColors[0], this.laneColors[2]);
    this.raysMat = makeRaysMaterial(this.laneColors[0], this.accent);
    this.disposables.push(this.laneMat, this.skyMat, this.raysMat);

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
    const barMat = glow(this.stripTex, 0.5);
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
      this.stage.add(pad);
      this.pads.push(pad);
      this.disposables.push(pad.geometry, pad.material);

      const pillar = new THREE.Mesh(new THREE.PlaneGeometry(LANE_HALF * 2, 2.6).translate(0, 1.3, 0), glow(beamTex, 0));
      pillar.material.color.copy(this.laneColors[l]).lerp(WHITE, 0.15);
      pillar.position.set(this.laneX(l), -0.03, -0.02);
      this.stage.add(pillar);
      this.pillars.push(pillar);
      this.disposables.push(pillar.geometry, pillar.material);
    }
    const lineGlow = new THREE.Mesh(flat(0.11, LANE_SPACING * 3.1).rotateY(Math.PI / 2), glow(this.stripTex, 0.85));
    lineGlow.material.color.copy(this.accent).lerp(WHITE, 0.4);
    lineGlow.position.set(0, -0.03, 0);
    lineGlow.renderOrder = 3;
    const hitBar = new THREE.Mesh(new THREE.BoxGeometry(LANE_SPACING * 3.06, 0.005, 0.012), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    hitBar.position.set(0, -0.03, 0);
    this.stage.add(lineGlow, hitBar);
    this.disposables.push(lineGlow.geometry, lineGlow.material, hitBar.geometry, hitBar.material);

    this.ringMesh = this.instanced(flat(0.5, 0.5), glow(ringTex), MAX_RINGS);
    for (let i = 0; i < MAX_RINGS; i++) this.rings.push({ lane: 0, born: -99, power: 0 });

    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(44, 44), makeFloorMaterial(this.accent));
    this.floor.rotation.order = 'YXZ';
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.renderOrder = -5;
    this.scene.add(this.floor);
    this.disposables.push(this.floor.geometry, this.floor.material as THREE.Material);

    this.stage.add(this.trackGroup);
    this.buildTrack();
    this.buildBackdrop(opts.coverUrl ?? null);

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
    this.judgmentTex = {
      'PERFECT+': makeJudgmentTexture('PERFECT+'),
      PERFECT: makeJudgmentTexture('PERFECT'),
      GOOD: makeJudgmentTexture('GOOD'),
      MISS: makeJudgmentTexture('MISS'),
    };
    Object.values(this.judgmentTex).forEach((t) => this.disposables.push(t));
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(0.48, 0.12),
        new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false }),
      );
      m.visible = false;
      this.stage.add(m);
      this.callouts.push({ mesh: m, born: -99, lane: 1 });
      this.disposables.push(m.geometry, m.material);
    }

    // Floating panels
    this.hud = makeCanvasPanel(0.9, 0.42, 640);
    this.hud.mesh.position.set(-1.2, 0.55, -1.1);
    this.hud.mesh.rotation.y = 0.5;
    this.lyrics = makeCanvasPanel(3.8, 0.62, 400);
    this.lyrics.mesh.position.set(0, 1.0, -4.0);
    this.results = makeCanvasPanel(1.6, 1.0, 640);
    this.results.mesh.position.set(0, 0.75, -1.7);
    this.results.mesh.visible = false;
    for (const p of [this.hud, this.lyrics, this.results]) {
      p.mesh.material.fog = false;
      p.mesh.renderOrder = 10;
      this.stage.add(p.mesh);
      this.disposables.push(p);
    }
  }

  // ── Geometry helpers ─────────────────────────────────────────────────────

  laneX(lane: number): number {
    return (lane - 1) * LANE_SPACING;
  }

  /** Roll of the track at distance d down the highway (corkscrew only). */
  roll(d: number): number {
    if (this.track !== 'corkscrew') return 0;
    const run = Math.max(0, d - CORKSCREW_FLAT);
    // Ease into the twist: starting at full rate puts a visible kink in the track.
    return (CORKSCREW_TWIST * run * run) / (run + 3);
  }

  /** Stage-local position of a lane (fractional for edges) at distance d. */
  pathPoint(lane: number, d: number, out = new THREE.Vector3()): THREE.Vector3 {
    const x = this.laneX(lane);
    if (this.track === 'corkscrew') {
      const a = this.roll(d);
      const R = CORKSCREW_RADIUS;
      const c = Math.cos(a), s = Math.sin(a);
      return out.set(x * c + R * s, R + x * s - R * c, -d);
    }
    return out.set(x, 0, -d);
  }

  private instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.count = 0;
    m.frustumCulled = false;
    this.stage.add(m);
    this.disposables.push(geo, mat);
    return m;
  }

  /** Lane ribbons and edge rails along the path; rebuilt when the track changes. */
  private buildTrack() {
    for (const child of [...this.trackGroup.children]) {
      this.trackGroup.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      if (mesh.material !== this.laneMat) (mesh.material as THREE.Material)?.dispose();
    }
    const SAMPLES = 90;
    const ds = (i: number) => -0.6 + (i / SAMPLES) * (SPAWN_DIST + 0.6);

    // Lanes: one mesh, lit by the lane shader.
    const pos: number[] = [], info: number[] = [], idx: number[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let l = 0; l < 3; l++) {
      for (let i = 0; i <= SAMPLES; i++) {
        const k = pos.length / 3;
        this.pathPoint(l - 0.485, ds(i), a);
        this.pathPoint(l + 0.485, ds(i), b);
        pos.push(a.x, a.y - 0.04, a.z, b.x, b.y - 0.04, b.z);
        info.push(0, ds(i), l, 1, ds(i), l);
        if (i < SAMPLES) idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const lanes = new THREE.BufferGeometry();
    lanes.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    lanes.setAttribute('info', new THREE.Float32BufferAttribute(info, 3));
    lanes.setIndex(idx);
    const laneMesh = new THREE.Mesh(lanes, this.laneMat);
    laneMesh.frustumCulled = false;
    laneMesh.renderOrder = -2;
    this.trackGroup.add(laneMesh);

    // Rails: a thin hot core with a wide glow, both fading into the distance.
    const gp: number[] = [], gu: number[] = [], gc: number[] = [], gi: number[] = [];
    for (const edge of [-0.5, 0.5, 1.5, 2.5]) {
      const outer = edge === -0.5 || edge === 2.5;
      const color = outer ? this.accent : this.accent.clone().lerp(WHITE, 0.6).multiplyScalar(0.3);
      for (const [half, gain] of outer ? [[0.17, 0.75], [0.03, 1.6]] : [[0.035, 1]]) {
        for (let i = 0; i <= SAMPLES; i++) {
          const d = ds(i), k = gp.length / 3;
          const f = gain * (1 - THREE.MathUtils.smoothstep(d, SPAWN_DIST * 0.4, SPAWN_DIST));
          this.pathPoint(edge - half, d, a);
          this.pathPoint(edge + half, d, b);
          gp.push(a.x, a.y - 0.034, a.z, b.x, b.y - 0.034, b.z);
          gu.push(0, 0.5, 1, 0.5);
          gc.push(color.r * f, color.g * f, color.b * f, color.r * f, color.g * f, color.b * f);
          if (i < SAMPLES) gi.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }
    }
    const rails = new THREE.BufferGeometry();
    rails.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    rails.setAttribute('uv', new THREE.Float32BufferAttribute(gu, 2));
    rails.setAttribute('color', new THREE.Float32BufferAttribute(gc, 3));
    rails.setIndex(gi);
    const railMesh = new THREE.Mesh(rails, new THREE.MeshBasicMaterial({
      map: this.stripTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
    }));
    railMesh.frustumCulled = false;
    railMesh.renderOrder = -1;
    this.trackGroup.add(railMesh);
  }

  setTrack(mode: TrackMode) {
    if (mode === this.track) return;
    this.track = mode;
    this.buildTrack();
  }

  private buildBackdrop(coverUrl: string | null) {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 20), this.skyMat);
    sky.renderOrder = -10;
    this.stage.add(sky);
    this.disposables.push(sky.geometry);

    // Faint stars, a few of them tinted from the cover.
    const N = 700;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 14 + Math.random() * 20;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.8 - 2;
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th) - 6;
      const k = Math.pow(Math.random(), 3) * 0.9 + 0.1;
      this.tmpC.copy(WHITE);
      if (i % 4 === 0) this.tmpC.lerp(this.laneColors[(i / 4) % 3], 0.7);
      col.set([this.tmpC.r * k, this.tmpC.g * k, this.tmpC.b * k], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({ size: 0.16, map: this.glowTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    const stars = new THREE.Points(g, m);
    stars.renderOrder = -9;
    this.stage.add(stars);
    this.disposables.push(g, m);

    // The song's cover hangs at the vanishing point like a sun, on a poster sunburst.
    const SUN = new THREE.Vector3(0, 8.4, -(SPAWN_DIST + 4));
    const rays = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), this.raysMat);
    rays.position.copy(SUN).setZ(SUN.z - 0.6);
    rays.renderOrder = -8;
    this.stage.add(rays);
    this.disposables.push(rays.geometry);

    if (!coverUrl) return;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(coverUrl, (tex) => {
      if (this.disposed) { tex.dispose(); return; }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(3.6, 72),
        new THREE.MeshBasicMaterial({ map: tex, color: 0xd8d8d8, transparent: true, fog: false, depthWrite: false, toneMapped: false }),
      );
      disc.position.copy(SUN);
      disc.renderOrder = -7;
      const rim = new THREE.Mesh(
        new THREE.RingGeometry(3.6, 3.72, 96),
        new THREE.MeshBasicMaterial({ color: this.accent, transparent: true, fog: false, depthWrite: false, toneMapped: false }),
      );
      rim.position.copy(SUN);
      rim.renderOrder = -6;
      this.stage.add(disc, rim);
      this.disposables.push(tex, disc.geometry, disc.material, rim.geometry, rim.material);
    }, undefined, () => { /* cover is decoration; ignore failures */ });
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

  onMiss(ns: VRNoteState, t: number) {
    this.callout('MISS', ns.note.lane, t);
  }

  private callout(j: Judgment, lane: number, t: number) {
    let slot = this.callouts[0];
    for (const c of this.callouts) if (c.born < slot.born) slot = c;
    slot.born = t;
    slot.lane = lane;
    slot.mesh.material.map = this.judgmentTex[j];
    slot.mesh.material.needsUpdate = true;
    slot.mesh.visible = true;
  }

  private burst(lane: number, n: number) {
    const base = this.pathPoint(lane, 0, this.tmpV);
    let spawned = 0;
    for (let i = 0; i < MAX_PARTICLES && spawned < n; i++) {
      const p = this.particles[i];
      if (p.life > 0) continue;
      const th = Math.random() * Math.PI * 2;
      const sp = 0.8 + Math.random() * 2.2;
      p.x = base.x + (Math.random() - 0.5) * 0.2;
      p.y = base.y + 0.04;
      p.z = base.z;
      p.vx = Math.cos(th) * sp * 0.6;
      p.vy = 1.2 + Math.random() * 2.4;
      p.vz = Math.sin(th) * sp * 0.35 - 0.25;
      p.max = p.life = 0.35 + Math.random() * 0.35;
      this.particleColorIdx[i] = lane;
      spawned++;
    }
  }

  // ── Per-frame update ─────────────────────────────────────────────────────

  update(t: number, dt: number, engine: VREngine, heldLanes: boolean[]) {
    const D = SPAWN_DIST;
    const speed = this.speed;
    const notes = engine.notes;
    const dummy = this.dummy;

    while (this.visStart < notes.length) {
      const n = notes[this.visStart];
      const end = n.note.time + (n.note.holdDuration ?? 0);
      if ((end - t) * speed < -2) this.visStart++;
      else break;
    }

    let nb = 0, nc = 0, nm = 0, nbead = 0, nline = 0, nhalo = 0;
    for (let i = this.visStart; i < notes.length; i++) {
      const ns = notes[i];
      const n = ns.note;
      const d = (n.time - t) * speed;
      if (d > D) break;
      const lane = n.lane;
      const laneColor = this.laneColors[lane];
      const hold = isHold(n);

      // Hold ribbon: from the head (pinned to the hit line while held) to the tail.
      if (hold && !ns.holdDone && !(ns.hit && !ns.holdActive && !ns.holdBroken)) {
        const dEnd = Math.min(D, (n.time + (n.holdDuration ?? 0) - t) * speed);
        const dStart = ns.holdActive ? 0 : d;
        if (dEnd > dStart) {
          const bright = ns.holdActive ? 0.85 + 0.15 * Math.sin(t * 30) : ns.holdBroken || ns.missed ? 0.18 : 0.55;
          this.tmpC.copy(laneColor).multiplyScalar(bright);
          const laneAt = (at: number) => holdLaneAt(n, clamp01((at / speed + t - n.time) / (n.holdDuration ?? 1)));
          let from = Math.max(dStart, -1);
          this.pathPoint(laneAt(from), from, this.tmpA);
          while (from < dEnd && nbead < MAX_BEADS) {
            const to = Math.min(dEnd, from + HOLD_STEP);
            this.pathPoint(laneAt(to), to, this.tmpB);
            this.beads.setMatrixAt(nbead, this.segment(this.tmpA, this.tmpB, this.roll(Math.max(0, (from + to) / 2))));
            this.beads.setColorAt(nbead, this.tmpC);
            nbead++;
            from = to;
            this.tmpA.copy(this.tmpB);
          }
          // Cap the tail so the moment to let go reads from a distance.
          if (dEnd < D) {
            this.pathPoint(laneAt(dEnd), dEnd, dummy.position);
            dummy.rotation.set(0, 0, this.roll(Math.max(0, dEnd)));
            dummy.scale.set(0.8, 1, 1.4);
            dummy.updateMatrix();
            this.strikeLines.setMatrixAt(nline, dummy.matrix);
            this.strikeLines.setColorAt(nline++, this.tmpC.copy(laneColor).lerp(WHITE, 0.6).multiplyScalar(ns.holdBroken || ns.missed ? 0.25 : 1));
          }
        }
        // A hold-swipe shows its arrow at the tail, where the swipe is judged.
        const rel = releaseDir(n);
        const dTail = (n.time + (n.holdDuration ?? 0) - t) * speed;
        if (rel && dTail > -0.3 && dTail < D && nc < MAX_NOTES) this.placeChevron(nc++, lane, Math.max(0, dTail), rel, ns.holdBroken || ns.missed ? 0.25 : 1);
      }

      // Head
      let headD = d;
      // Grow in at the far end; a full-size key there is a black chip against the horizon.
      let scale = Math.min(1, Math.max(0.01, (D - d) / 3.5));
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

      this.pathPoint(ns.holdActive ? holdLaneAt(n, clamp01((t - n.time) / (n.holdDuration ?? 1))) : lane, headD, dummy.position);
      dummy.position.y += lift;
      dummy.rotation.set(0, 0, this.roll(Math.max(0, headD)));
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();

      if (ns.isMine) {
        if (nm < 48) {
          dummy.rotation.set(t * 3, t * 2, 0);
          dummy.updateMatrix();
          this.mines.setMatrixAt(nm++, dummy.matrix);
          dummy.rotation.set(0, 0, 0);
          this.halo(nhalo++, MINE_RED, 0.7 + 0.3 * Math.sin(t * 9), headD);
        }
        continue;
      }

      const dim = ns.missed ? 0.25 : 1;
      if (!ns.missed) this.halo(nhalo++, laneColor, ns.holdActive ? 1.3 : n.type === 'accent' ? 1.2 : 0.8, headD);
      dummy.updateMatrix();
      this.tmpC.copy(laneColor).multiplyScalar(dim);
      this.notesBody.setMatrixAt(nb, dummy.matrix);
      this.notesBody.setColorAt(nb, this.tmpC);
      const roll = dummy.rotation.z;
      dummy.position.x -= Math.sin(roll) * 0.036 * scale;
      dummy.position.y += Math.cos(roll) * 0.036 * scale;
      dummy.updateMatrix();
      this.notesTop.setMatrixAt(nb, dummy.matrix);
      if (n.type === 'accent') this.tmpC.setRGB(1, 0.86, 0.4);
      else this.tmpC.setRGB(1, 0.97, 0.92);
      this.notesTop.setColorAt(nb, this.tmpC.multiplyScalar(dim));
      dummy.position.x -= Math.sin(roll) * 0.016 * scale;
      dummy.position.y += Math.cos(roll) * 0.016 * scale;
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

    // Beat bars sweep toward the player.
    const beat = 60 / Math.max(40, this.opts.bpm || 120);
    let nbar = 0;
    const k0 = Math.ceil((t - 0.15) / beat);
    for (let k = Math.max(0, k0); nbar < MAX_BARS; k++) {
      const d = (k * beat - t) * speed;
      if (d > D) break;
      this.pathPoint(1, d, dummy.position);
      dummy.position.y -= 0.036;
      dummy.rotation.set(0, 0, this.roll(Math.max(0, d)));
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
    this.floor.position.set(this.stage.position.x, 0, this.stage.position.z);
    this.floor.rotation.y = this.stage.rotation.y;

    // Shockwaves
    let nring = 0;
    for (const ring of this.rings) {
      const k = (t - ring.born) / 0.38;
      if (k < 0 || k >= 1) continue;
      this.pathPoint(ring.lane, 0, dummy.position);
      dummy.position.y -= 0.025;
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
      this.pathPoint(c.lane, 0, c.mesh.position);
      c.mesh.position.y += 0.3 + age * 0.35;
      c.mesh.position.z += 0.05;
      c.mesh.material.opacity = 1 - age / 0.55;
      const s = age < 0.06 ? 0.7 + (age / 0.06) * 0.3 : 1;
      c.mesh.scale.setScalar(s);
    }
  }

  /** Light a key throws on the track under it. `dummy` already holds the key's position. */
  private halo(i: number, color: THREE.Color, power: number, d: number) {
    const dummy = this.dummy;
    const { x, y } = dummy.position;
    const r = dummy.rotation.z, s = dummy.scale.x;
    dummy.position.x += Math.sin(r) * 0.03;
    dummy.position.y -= Math.cos(r) * 0.03;
    dummy.updateMatrix();
    this.halos.setMatrixAt(i, dummy.matrix);
    this.halos.setColorAt(i, this.tmpC.copy(color).multiplyScalar(power * distanceFade(d) * (2 - s)));
    dummy.position.x = x;
    dummy.position.y = y;
  }

  /** Matrix that stretches a unit quad from `a` to `b`, sheared so neighbours meet with no gap. */
  private segment(a: THREE.Vector3, b: THREE.Vector3, roll: number): THREE.Matrix4 {
    const w = 0.22, c = Math.cos(roll), s = Math.sin(roll);
    return this.tmpM.set(
      w * c, -s, a.x - b.x, (a.x + b.x) / 2,
      w * s, c, a.y - b.y, (a.y + b.y) / 2 - 0.022,
      0, 0, a.z - b.z, (a.z + b.z) / 2,
      0, 0, 0, 1,
    );
  }

  /** Stand an arrow card up off the track, along the track's local up. */
  private placeChevron(i: number, lane: number, d: number, dir: string, dim: number) {
    const dummy = this.dummy;
    const r = this.roll(Math.max(0, d));
    this.pathPoint(lane, d, dummy.position);
    dummy.position.x += -Math.sin(r) * 0.17;
    dummy.position.y += Math.cos(r) * 0.17;
    dummy.rotation.set(0, 0, r + (DIR_ANGLE[dir] ?? 0));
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
    for (const p of this.particles) p.life = 0;
    for (const c of this.callouts) c.mesh.visible = false;
    for (const ring of this.rings) ring.born = -99;
    this.padLevel = [0, 0, 0];
    this.pillarLevel = [0, 0, 0];
    this.energy = 0;
  }

  dispose() {
    this.disposed = true;
    for (const child of [...this.trackGroup.children]) {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      if (mesh.material !== this.laneMat) (mesh.material as THREE.Material)?.dispose();
    }
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }
}

export { JUDGMENT_COLORS };
