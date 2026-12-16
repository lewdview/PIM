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
import type { VREngine, VRNoteState, Judgment, JudgeEvent } from './vrEngine';
import { holdLaneAt, isHold, releaseDir, requiredDir } from './vrEngine';
import { makeCanvasPanel, makeChevronTexture, makeJudgmentTexture, JUDGMENT_COLORS, type CanvasPanel } from './vrText';

export type TrackMode = 'straight' | 'corkscrew';

export const LANE_SPACING = 0.42;
export const LANE_HALF = 0.2;
export const SPAWN_DIST = 22;

const MAX_NOTES = 180;
const MAX_BEADS = 900;
const MAX_BARS = 64;
const MAX_PARTICLES = 420;
const CORKSCREW_RADIUS = 0.95;
const CORKSCREW_TWIST = 0.16; // radians per metre once past the flat run-in
const CORKSCREW_FLAT = 2.2; // metres of flat track before the hit line

const DIR_ANGLE: Record<string, number> = {
  up: 0, 'up-right': -Math.PI / 4, right: -Math.PI / 2, 'down-right': (-3 * Math.PI) / 4,
  down: Math.PI, 'down-left': (3 * Math.PI) / 4, left: Math.PI / 2, 'up-left': Math.PI / 4,
};

const WHITE = new THREE.Color(1, 1, 1);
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

function makeSparkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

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
  private trackGroup = new THREE.Group();
  private pads: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>[] = [];
  private padLevel = [0, 0, 0];
  private pillars: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>[] = [];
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
  private tmpC = new THREE.Color();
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
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x222233, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(0.6, 3, 2);
    this.scene.add(key);
    this.scene.add(this.stage);

    this.flatCamera = new THREE.PerspectiveCamera(68, 16 / 9, 0.05, 80);

    // Notes: piano keys. A lane-coloured body with an ivory top face.
    const bodyGeo = new THREE.BoxGeometry(0.32, 0.075, 0.2);
    const bodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.notesBody = this.instanced(bodyGeo, bodyMat, MAX_NOTES);
    const topGeo = new THREE.BoxGeometry(0.27, 0.014, 0.16);
    const topMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.notesTop = this.instanced(topGeo, topMat, MAX_NOTES);
    const chevGeo = new THREE.PlaneGeometry(0.2, 0.2);
    const chevTex = makeChevronTexture();
    const chevMat = new THREE.MeshBasicMaterial({ map: chevTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.chevrons = this.instanced(chevGeo, chevMat, MAX_NOTES);
    this.disposables.push(chevTex);
    const mineGeo = new THREE.OctahedronGeometry(0.11, 0);
    const mineMat = new THREE.MeshLambertMaterial({ color: 0xff2a4d, emissive: 0x550011 });
    this.mines = this.instanced(mineGeo, mineMat, 48);
    const beadGeo = new THREE.BoxGeometry(0.15, 0.02, 0.17);
    const beadMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, toneMapped: false });
    this.beads = this.instanced(beadGeo, beadMat, MAX_BEADS);
    const barGeo = new THREE.BoxGeometry(LANE_SPACING * 3.2, 0.006, 0.025);
    const barMat = new THREE.MeshBasicMaterial({ color: this.accent, transparent: true, opacity: 0.35, toneMapped: false });
    this.bars = this.instanced(barGeo, barMat, MAX_BARS);

    // Hit line: three target pads and a bright bar.
    for (let l = 0; l < 3; l++) {
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(LANE_HALF * 2 - 0.02, 0.01, 0.24),
        new THREE.MeshBasicMaterial({ color: this.laneColors[l], transparent: true, opacity: 0.3, toneMapped: false }),
      );
      pad.position.set(this.laneX(l), -0.035, 0);
      this.stage.add(pad);
      this.pads.push(pad);
      this.disposables.push(pad.geometry, pad.material);

      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(LANE_HALF * 1.6, 3.2, 0.12),
        new THREE.MeshBasicMaterial({ color: this.laneColors[l], transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      );
      pillar.position.set(this.laneX(l), 1.6, -0.05);
      this.stage.add(pillar);
      this.pillars.push(pillar);
      this.disposables.push(pillar.geometry, pillar.material);
    }
    const hitBar = new THREE.Mesh(
      new THREE.BoxGeometry(LANE_SPACING * 3.1, 0.012, 0.018),
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    );
    hitBar.position.set(0, -0.03, 0.12);
    this.stage.add(hitBar);
    this.disposables.push(hitBar.geometry, hitBar.material);

    this.stage.add(this.trackGroup);
    this.buildTrack();
    this.buildBackdrop(opts.coverUrl ?? null);

    // Particles
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3).fill(-999), 3));
    this.particleGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    const sparkTex = makeSparkTexture();
    this.disposables.push(sparkTex);
    const pMat = new THREE.PointsMaterial({ size: 0.04, map: sparkTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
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
    return CORKSCREW_TWIST * run;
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
      (mesh.material as THREE.Material)?.dispose();
    }
    const SAMPLES = 90;
    const ds = (i: number) => -0.6 + (i / SAMPLES) * (SPAWN_DIST + 0.6);

    for (let l = 0; l < 3; l++) {
      const pos: number[] = [];
      const idx: number[] = [];
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      for (let i = 0; i <= SAMPLES; i++) {
        this.pathPoint(l - 0.47, ds(i), a);
        this.pathPoint(l + 0.47, ds(i), b);
        pos.push(a.x, a.y - 0.04, a.z, b.x, b.y - 0.04, b.z);
        if (i < SAMPLES) {
          const k = i * 2;
          idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      const c = this.laneColors[l].clone().multiplyScalar(0.1);
      const ribbon = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
      this.trackGroup.add(ribbon);
    }

    for (const edge of [-0.5, 0.5, 1.5, 2.5]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= SAMPLES; i++) pts.push(this.pathPoint(edge, ds(i)).add(new THREE.Vector3(0, -0.035, 0)));
      const curve = new THREE.CatmullRomCurve3(pts);
      const outer = edge === -0.5 || edge === 2.5;
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, SAMPLES * 2, outer ? 0.012 : 0.006, 6, false),
        new THREE.MeshBasicMaterial({ color: outer ? this.accent : new THREE.Color(0xffffff), transparent: true, opacity: outer ? 0.95 : 0.35, toneMapped: false }),
      );
      this.trackGroup.add(tube);
    }
  }

  setTrack(mode: TrackMode) {
    if (mode === this.track) return;
    this.track = mode;
    this.buildTrack();
  }

  private buildBackdrop(coverUrl: string | null) {
    // A field of faint stars so motion reads even where the track is dark.
    const N = 500;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 14 + Math.random() * 20;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.8 - 2;
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th) - 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ size: 0.06, color: 0xffffff, transparent: true, opacity: 0.55, fog: false, toneMapped: false });
    this.stage.add(new THREE.Points(g, m));
    this.disposables.push(g, m);

    if (!coverUrl) return;
    // The song's cover hangs at the vanishing point like a sun.
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(coverUrl, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(7, 7),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.45, fog: false, depthWrite: false, toneMapped: false }),
      );
      plane.position.set(0, 9, -(SPAWN_DIST + 4));
      plane.renderOrder = -1;
      this.stage.add(plane);
      this.disposables.push(tex, plane.geometry, plane.material);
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

    let nb = 0, nc = 0, nm = 0, nbead = 0;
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
          for (let bd = Math.max(dStart, -1); bd <= dEnd && nbead < MAX_BEADS; bd += 0.18) {
            this.pathPoint(holdLaneAt(n, clamp01((bd / speed + t - n.time) / (n.holdDuration ?? 1))), bd, dummy.position);
            dummy.position.y -= 0.02;
            dummy.rotation.set(0, 0, this.roll(Math.max(0, bd)));
            dummy.scale.setScalar(1);
            dummy.updateMatrix();
            this.beads.setMatrixAt(nbead, dummy.matrix);
            this.beads.setColorAt(nbead, this.tmpC);
            nbead++;
          }
        }
        // A hold-swipe shows its arrow at the tail, where the swipe is judged.
        const rel = releaseDir(n);
        const dTail = (n.time + (n.holdDuration ?? 0) - t) * speed;
        if (rel && dTail > -0.3 && dTail < D && nc < MAX_NOTES) this.placeChevron(nc++, lane, Math.max(0, dTail), rel, ns.holdBroken || ns.missed ? 0.25 : 1);
      }

      // Head
      let headD = d;
      let scale = 1;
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
        }
        continue;
      }

      const dim = ns.missed ? 0.25 : 1;
      this.tmpC.copy(laneColor).multiplyScalar(dim);
      this.notesBody.setMatrixAt(nb, dummy.matrix);
      this.notesBody.setColorAt(nb, this.tmpC);
      dummy.position.y += 0.045 * scale;
      dummy.updateMatrix();
      this.notesTop.setMatrixAt(nb, dummy.matrix);
      if (n.type === 'accent') this.tmpC.setRGB(1, 0.86, 0.4);
      else this.tmpC.setRGB(1, 0.97, 0.92);
      this.notesTop.setColorAt(nb, this.tmpC.multiplyScalar(dim));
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

    // Beat bars sweep toward the player.
    const beat = 60 / Math.max(40, this.opts.bpm || 120);
    let nbar = 0;
    const k0 = Math.ceil((t - 0.15) / beat);
    for (let k = Math.max(0, k0); nbar < MAX_BARS; k++) {
      const d = (k * beat - t) * speed;
      if (d > D) break;
      this.pathPoint(1, d, dummy.position);
      dummy.position.y -= 0.038;
      dummy.rotation.set(0, 0, this.roll(Math.max(0, d)));
      dummy.scale.set(1, k % 4 === 0 ? 2.2 : 1, k % 4 === 0 ? 2 : 1);
      dummy.updateMatrix();
      this.bars.setMatrixAt(nbar++, dummy.matrix);
    }
    this.commit(this.bars, nbar, false);

    // Pads, pillars
    for (let l = 0; l < 3; l++) {
      if (heldLanes[l]) this.padLevel[l] = Math.max(this.padLevel[l], 0.5);
      this.pads[l].material.opacity = 0.22 + this.padLevel[l] * 0.75;
      this.padLevel[l] = Math.max(0, this.padLevel[l] - dt * 4);
      this.pillars[l].material.opacity = this.pillarLevel[l] * 0.35;
      this.pillars[l].scale.y = 0.4 + this.pillarLevel[l] * 0.6;
      this.pillars[l].position.y = 1.6 * this.pillars[l].scale.y;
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
    this.padLevel = [0, 0, 0];
    this.pillarLevel = [0, 0, 0];
  }

  dispose() {
    for (const child of [...this.trackGroup.children]) {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material)?.dispose();
    }
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }
}

export { JUDGMENT_COLORS };
