// ═══════════════════════════════════════════════════════════════
//  PIM VR — drawing Slice
//  Notes are tablets cut from the song's cover: the left lane carries the
//  left of the painting, the middle the middle, the right the right, and
//  high notes the top of it. A cut splits the tablet along the line the
//  hand really took. Holds come in as a circle to hit; once hit, the mic
//  is in the hand and its line runs ahead, showing where it will go. Everything is instanced: about a dozen draws, however dense.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { PAINTING } from './vrColors';
import { holdLaneAt, isHold, releaseDir, requiredDir, slideTarget, type SwipeDir, type VREngine } from './vrEngine';
import { makeGateTexture } from './vrLook';
import { LEVELS, type Body, type SliceEvent, type SliceJudge } from './vrSlice';

const W = 0.4, H = 0.31, DEPTH = 0.09; // as big as the sectors allow without touching
const VIEW = 44; // metres ahead that notes can be seen
const MAX = 90, MAX_HALVES = 40, MAX_BEAMS = 420, MAX_FX = 16;
const HALF_LIFE = 0.55;
const TRAIL = 14;

const ANGLE: Record<SwipeDir, number> = {
  up: 0, 'up-right': -Math.PI / 4, right: -Math.PI / 2, 'down-right': (-3 * Math.PI) / 4,
  down: Math.PI, 'down-left': (3 * Math.PI) / 4, left: Math.PI / 2, 'up-left': Math.PI / 4,
};
const WHITE = new THREE.Color(1, 1, 1);
/** Swipe and catch notes are blocks with their arrow inside: the face's level slot carries 10 + the arrow's angle. */
const ARROW = 10;
function noteDir(n: VRNoteState['note']): SwipeDir | undefined {
  const to = slideTarget(n);
  return to !== undefined ? (to > n.lane ? 'right' : 'left') : requiredDir(n);
}
const Z = new THREE.Vector3(0, 0, 1);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const fade = (d: number) => 1 - THREE.MathUtils.smoothstep(d, VIEW * 0.45, VIEW);

/** What the view needs from the stage it draws on. */
export interface SliceStage {
  readonly world: THREE.Group;
  readonly stage: THREE.Group;
  readonly laneColors: THREE.Color[];
  readonly accent: THREE.Color;
  readonly light: THREE.Color;
  readonly background: THREE.Color;
  readonly speed: number;
  laneX(lane: number): number;
  /** World place and facing of a point `d` metres ahead, at (x, y) in front of the player. */
  spot(x: number, y: number, d: number, pos: THREE.Vector3, quat: THREE.Quaternion): void;
  textures: { glow: THREE.Texture; strip: THREE.Texture; ring: THREE.Texture; chevron: THREE.Texture; matcap: THREE.Texture };
}

interface Half { born: number; lane: number; y: number; arrow: number; nx: number; ny: number; side: number; x: number; py: number; vx: number; vy: number; spin: number; }
interface Fx { born: number; lane: number; x: number; y: number; angle: number; cut: boolean; }

/** Instanced tablets: cover art on the face, the lane's colour round the rim, light inside where they're cut. */
class Tablets {
  readonly mesh: THREE.InstancedMesh;
  private info: THREE.InstancedBufferAttribute;
  private cut: THREE.InstancedBufferAttribute;
  n = 0;

  constructor(mat: THREE.ShaderMaterial, max: number, parent: THREE.Object3D) {
    const g = new RoundedBoxGeometry(W, H, DEPTH, 2, 0.022);
    this.info = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.cut = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    for (const a of [this.info, this.cut]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aInfo', this.info);
    g.setAttribute('aCut', this.cut);
    this.mesh = new THREE.InstancedMesh(g, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    parent.add(this.mesh);
  }

  put(m: THREE.Matrix4, lane: number, level: number, glow: number, dim: number, nx = 0, ny = 0, side = 0, heat = 0) {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    this.mesh.setMatrixAt(this.n, m);
    this.info.setXYZW(this.n, lane, level, glow, dim);
    this.cut.setXYZW(this.n++, nx, ny, side, heat);
  }

  commit() {
    this.mesh.count = this.n;
    this.n = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.info.needsUpdate = true;
    this.cut.needsUpdate = true;
  }
}

export class SliceView {
  private ahead = new THREE.Group(); // in the world, travelling toward the player
  private near = new THREE.Group(); // around the player
  private s: SliceStage;
  private mat: THREE.ShaderMaterial;
  private notes: Tablets;
  private halves: Tablets;
  private mics: THREE.InstancedMesh;
  private circles: THREE.InstancedMesh;
  private mines: THREE.InstancedMesh;
  private q2 = new THREE.Quaternion();
  private e = new THREE.Euler();
  private beams: THREE.InstancedMesh;
  private glows: THREE.InstancedMesh;
  private shadows: THREE.InstancedMesh;
  private chevrons: THREE.InstancedMesh;
  private rings: THREE.InstancedMesh;
  private slashes: THREE.InstancedMesh;
  private fists: THREE.InstancedMesh;
  private gates: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private gateLevel = [0, 0, 0];
  private pieces: Half[] = [];
  private fx: Fx[] = [];
  private nextPiece = 0;
  private nextFx = 0;
  private first = 0;
  private trails: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; a: THREE.Vector3[]; b: THREE.Vector3[]; heat: number[] }[] = [];
  private owned: { dispose(): void }[] = [];
  private d = new THREE.Object3D();
  private p = new THREE.Vector3();
  private q = new THREE.Vector3();
  private quat = new THREE.Quaternion();
  private m = new THREE.Matrix4();
  private c = new THREE.Color();

  constructor(stage: SliceStage, sleeve: HTMLCanvasElement | null) {
    this.s = stage;
    stage.world.add(this.ahead);
    stage.stage.add(this.near);
    const { glow, strip, ring, matcap } = stage.textures;

    const art = new THREE.CanvasTexture(sleeve ?? document.createElement('canvas'));
    art.colorSpace = THREE.SRGBColorSpace;
    art.anisotropy = 8;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uArt: { value: art }, uHasArt: { value: sleeve ? 1 : 0 },
        uPaint: { value: new THREE.Vector4(PAINTING.x, PAINTING.y, PAINTING.w, PAINTING.h) },
        uLanes: { value: stage.laneColors }, uLight: { value: stage.light }, uBg: { value: stage.background },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aInfo;
        attribute vec4 aCut;
        uniform vec3 uLanes[3];
        varying vec3 vP, vN, vV, vLane;
        varying vec4 vInfo, vCut;
        void main() {
          vP = position;
          vN = normal;
          vInfo = aInfo;
          vCut = aCut;
          vLane = uLanes[int(aInfo.x + 0.5)];
          vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          vV = mv.xyz;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uArt;
        uniform float uHasArt;
        uniform vec4 uPaint;
        uniform vec3 uLight, uBg;
        varying vec3 vP, vN, vV, vLane;
        varying vec4 vInfo, vCut;
        void main() {
          vec2 f = vP.xy / vec2(${(W / 2).toFixed(3)}, ${(H / 2).toFixed(3)});
          float seam = 0.0;
          if (vCut.z != 0.0) {
            float k = dot(vP.xy, vCut.xy) * vCut.z;
            if (k < 0.0) discard;
            seam = exp(-k * 42.0) * vCut.w;
          }
          vec3 col;
          if (!gl_FrontFacing) {
            // Looking into a cut tablet: it is full of light.
            col = mix(vLane, uLight, 0.45) * (0.5 + vCut.w);
          } else {
            // A thick neon frame in the lane's colour, so lanes read apart even on alike art,
            // and a bar that says which lane without colour: left edge, right edge, or top and bottom.
            float rim = smoothstep(0.66, 0.78, max(abs(f.x), abs(f.y)));
            float lane = vInfo.x;
            float mark = lane < 0.5 ? 1.0 - smoothstep(-0.7, -0.62, f.x) : lane > 1.5 ? smoothstep(0.62, 0.7, f.x) : smoothstep(0.55, 0.64, abs(f.y));
            if (vN.z > 0.6 && vInfo.y > 5.0) {
              // A block with its chevron inside, pointing the way to swipe.
              float a = vInfo.y - ${ARROW.toFixed(1)};
              vec2 g = mat2(cos(a), -sin(a), sin(a), cos(a)) * (f * vec2(1.0, ${(H / W).toFixed(4)}));
              vec2 q = vec2(abs(g.x), g.y);
              // Distance to an upward chevron: two strokes meeting at the top.
              vec2 pa = q - vec2(0.0, 0.25), ba = vec2(0.46, -0.46);
              float d = length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
              float stroke = 1.0 - smoothstep(0.13, 0.16, d);
              float edge = 1.0 - smoothstep(0.2, 0.24, d);
              col = vLane * (0.22 + 0.12 * f.y);
              col = mix(col, vec3(0.02), edge);
              col = mix(col, mix(vLane, uLight, 0.55) * 1.7, stroke);
              col = mix(col, vLane * 1.35, rim);
              col = mix(col, mix(vLane, uLight, 0.6) * 1.5, smoothstep(0.93, 0.99, max(abs(f.x), abs(f.y))));
            } else if (vN.z > 0.6) {
              vec2 uv = vec2(uPaint.x + uPaint.z * (vInfo.x + 0.5 + f.x * 0.5) / 3.0, 0.0);
              float tall = uPaint.z / 3.0 * ${(H / W).toFixed(4)};
              float mid = mix(uPaint.y + uPaint.w - tall * 0.5, uPaint.y + tall * 0.5, vInfo.y);
              uv.y = 1.0 - (mid - f.y * 0.5 * tall);
              vec3 paint = texture2D(uArt, uv).rgb;
              col = mix(vLane * (0.25 + 0.25 * f.y), mix(paint * 1.05, vLane, 0.18), uHasArt);
              col = mix(col, vLane * 1.35, max(rim, mark));
              col = mix(col, mix(vLane, uLight, 0.6) * 1.5, smoothstep(0.93, 0.99, max(abs(f.x), abs(f.y))));
            } else col = vLane * (0.8 + 0.4 * max(0.0, vN.y));
            col += vLane * vInfo.z * (0.12 + 0.6 * rim);
          }
          col += mix(vLane, uLight, 0.7) * seam * 1.6;
          col *= vInfo.w;
          col = mix(col, uBg, smoothstep(${(VIEW * 0.5).toFixed(1)}, ${VIEW.toFixed(1)}, length(vV)));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
      side: THREE.DoubleSide,
    });
    this.owned.push(art, this.mat);
    this.notes = new Tablets(this.mat, MAX, this.ahead);
    this.halves = new Tablets(this.mat, MAX_HALVES, this.near);

    const add = (map: THREE.Texture | null, extra: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({
      map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false, ...extra,
    });
    this.mics = this.instanced(micGeometry(), makeMicMaterial(stage.light), MAX, this.ahead);
    this.circles = this.instanced(new THREE.CircleGeometry(0.2, 48), makeCircleMaterial(stage.light), MAX, this.ahead);
    this.mines = this.instanced(mineGeometry(), new THREE.MeshMatcapMaterial({ matcap, color: 0xff2440, flatShading: true, toneMapped: false }), 64, this.ahead);
    this.beams = this.instanced(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2), add(null), MAX_BEAMS, this.ahead);
    this.glows = this.instanced(new THREE.PlaneGeometry(1, 1), add(glow, { opacity: 0.55 }), MAX, this.ahead);
    this.shadows = this.instanced(new THREE.PlaneGeometry(0.5, 0.7).rotateX(-Math.PI / 2), add(glow, { opacity: 0.5 }), MAX, this.ahead);
    const arrow = makeArrowTexture();
    this.owned.push(arrow);
    this.chevrons = this.instanced(new THREE.PlaneGeometry(0.3, 0.3), new THREE.MeshBasicMaterial({ map: arrow, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false }), MAX * 3, this.ahead);
    this.rings = this.instanced(new THREE.PlaneGeometry(0.5, 0.5), add(ring), MAX_FX, this.near);
    this.slashes = this.instanced(new THREE.PlaneGeometry(0.07, 1.1), add(strip), MAX_FX, this.near);
    this.fists = this.instanced(new THREE.SphereGeometry(0.045, 16, 12), new THREE.MeshMatcapMaterial({ matcap, toneMapped: false }), 2, this.near);

    // A faint frame round each sector, at the depth where notes are due.
    const gate = makeGateTexture();
    this.owned.push(gate);
    for (let l = 0; l < 3; l++) {
      const g = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.92), add(gate));
      g.material.color.copy(stage.laneColors[l]);
      g.position.set(stage.laneX(l), 0.2, 0);
      g.renderOrder = 2;
      this.near.add(g);
      this.gates.push(g);
      this.owned.push(g.geometry, g.material);
    }

    for (let i = 0; i < 4; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(THREE.DynamicDrawUsage));
      const idx: number[] = [];
      for (let k = 0; k < TRAIL - 1; k++) idx.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2);
      geo.setIndex(idx);
      const mesh = new THREE.Mesh(geo, add(null, { vertexColors: true, opacity: 0.75 }));
      mesh.frustumCulled = false;
      this.near.add(mesh);
      this.owned.push(geo, mesh.material);
      this.trails.push({ mesh, a: [], b: [], heat: [] });
    }
    for (let i = 0; i < MAX_HALVES; i++) this.pieces.push({ born: -9, lane: 0, y: 0, arrow: 0, nx: 1, ny: 0, side: 1, x: 0, py: 0, vx: 0, vy: 0, spin: 0 });
    for (let i = 0; i < MAX_FX; i++) this.fx.push({ born: -9, lane: 0, x: 0, y: 0, angle: 0, cut: false });
  }

  private instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, parent: THREE.Object3D): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, WHITE);
    m.count = 0;
    m.frustumCulled = false;
    parent.add(m);
    this.owned.push(geo, mat);
    return m;
  }

  set visible(on: boolean) {
    this.ahead.visible = this.near.visible = on;
  }

  reset() {
    this.first = 0;
    for (const p of this.pieces) p.born = -9;
    for (const f of this.fx) f.born = -9;
    for (const t of this.trails) t.a.length = t.b.length = t.heat.length = 0;
  }

  /** Something was cut, caught, pulled or thrown. */
  onEvent(e: SliceEvent, t: number, level: number) {
    if (e.ev.judgment === 'MISS') return;
    const lane = e.ev.ns.note.lane;
    const f = this.fx[this.nextFx++ % MAX_FX];
    Object.assign(f, { born: t, lane: e.ev.lane, x: e.x, y: e.y, angle: Math.atan2(-e.dx, e.dy), cut: e.kind === 'cut' });
    if (e.kind === 'catch') return;
    // Two halves, parting across the cut and carried along by the swing.
    const nx = -e.dy, ny = e.dx;
    for (const side of [1, -1]) {
      Object.assign(this.pieces[this.nextPiece++ % MAX_HALVES], {
        born: t, lane, y: level, arrow: noteDir(e.ev.ns.note) ? ARROW + ANGLE[noteDir(e.ev.ns.note)!] : 0, nx, ny, side, x: e.x, py: e.y,
        vx: e.dx * 1.1 + nx * side * 0.75, vy: e.dy * 1.1 + ny * side * 0.75 + 0.35, spin: side * (2 + Math.random() * 3),
      });
    }
  }

  update(t: number, dt: number, engine: VREngine, judge: SliceJudge, bodies: Body[], rider: number) {
    const S = this.s, d = this.d, speed = S.speed, notes = engine.notes;
    while (this.first < notes.length) {
      const n = notes[this.first].note;
      if ((n.time + (n.holdDuration ?? 0)) * speed - rider < -3) this.first++;
      else break;
    }
    let nMic = 0, nBeam = 0, nGlow = 0, nChev = 0, nCircle = 0, nMine = 0;
    const circle = (x: number, y: number, dist: number, scale: number, col: THREE.Color) => {
      if (nCircle >= MAX) return;
      S.spot(x, y, dist, d.position, d.quaternion);
      d.scale.setScalar(scale);
      d.updateMatrix();
      this.circles.setMatrixAt(nCircle, d.matrix);
      this.circles.setColorAt(nCircle++, col);
    };
    const want = [0, 0, 0];

    const chevron = (x: number, y: number, dist: number, dir: SwipeDir, power: number, lane: number) => {
      if (nChev >= this.chevrons.instanceMatrix.count) return;
      S.spot(x, y, dist, d.position, d.quaternion);
      d.position.add(this.p.set(0, 0, DEPTH / 2 + 0.03).applyQuaternion(d.quaternion));
      d.quaternion.multiply(this.quat.setFromAxisAngle(Z, ANGLE[dir]));
      d.scale.setScalar(1);
      d.updateMatrix();
      this.chevrons.setMatrixAt(nChev, d.matrix);
      this.chevrons.setColorAt(nChev++, this.c.copy(S.laneColors[lane]).lerp(S.light, 0.35).multiplyScalar(0.5 + power * 1.3));
    };

    for (let i = this.first; i < notes.length; i++) {
      const ns = notes[i], n = ns.note;
      const dist = n.time * speed - rider;
      if (dist > VIEW) break;
      const lane = n.lane, color = S.laneColors[lane];
      const y = judge.height(ns), level = y / LEVELS[2];
      const dead = ns.missed || ns.holdBroken;
      const dur = n.holdDuration ?? 0;
      const holder = judge.holder(ns);
      const hand = holder === null ? null : bodies[holder];

      if (ns.isMine) {
        // Deluxe mines: a red spiked ball. Don't cut it.
        if (ns.hit || nMine >= 64 || dist < -0.6) continue;
        S.spot(S.laneX(lane), y, dist, d.position, d.quaternion);
        d.quaternion.multiply(this.q2.setFromEuler(this.e.set(t * 1.7 + i, t * 2.3, 0)));
        d.scale.setScalar(1 + 0.12 * Math.max(0, Math.sin(t * 12)));
        d.updateMatrix();
        this.mines.setMatrixAt(nMine++, d.matrix);
        continue;
      }

      if (isHold(n) && !ns.holdDone && !ns.missed) {
        // The mic's line: from the mic (or the hand that has it) back to where it ends.
        const soon = clamp01(1 - (n.time - t) / 0.9);
        const moving = !!judge.path(ns);
        const nowAt = judge.where(ns, Math.max(n.time, t));
        const nowLane = Math.round((nowAt.x - S.laneX(0)) / (S.laneX(1) - S.laneX(0)));
        if (!dead) want[nowLane] = Math.max(want[nowLane], ns.holdActive ? 1 : soon * 0.7);
        const to = slideTarget(n);
        if (to !== undefined && !dead) want[to] = Math.max(want[to], ns.holdActive ? 1 : soon * 0.45);
        const from = ns.holdActive ? 0 : Math.max(0, dist);
        const end = Math.min(VIEW, (n.time + dur) * speed - rider);
        const at = (z: number, out: THREE.Vector3) => {
          const time = (z + rider) / speed;
          const k = clamp01((time - n.time) / dur);
          // A moving hold's line is its route: where it crosses you is where your hand goes.
          const w = moving ? judge.where(ns, time) : { x: S.laneX(0) + holdLaneAt(n, k) * (S.laneX(1) - S.laneX(0)), y };
          // While it's held the line carries a voice.
          const wave = ns.holdActive ? Math.sin(z * 5 + t * 22) * 0.035 * clamp01(z / 0.5) * (0.6 + 0.4 * Math.sin(t * 9 + z)) : 0;
          S.spot(w.x, w.y + wave, z, out, d.quaternion);
        };
        if (ns.holdActive && hand?.seen && !moving) S.spot(hand.pos.x, hand.pos.y, -hand.pos.z, this.p, d.quaternion);
        else at(from, this.p);
        // Held and moving: a ring where the hand should be right now.
        if (ns.holdActive && moving && !dead) {
          const onBeat = 1 + 0.25 * Math.max(0, Math.sin(t * 14));
          circle(nowAt.x, nowAt.y, 0, 0.6 * onBeat, this.c.copy(color).multiplyScalar(1.3));
        }
        const stepLen = moving ? 0.2 : ns.holdActive ? 0.28 : 0.8;
        this.c.copy(color).multiplyScalar(dead ? 0.12 : ns.holdActive ? 1 : 0.6);
        for (let z = from; z < end - 0.01 && nBeam < MAX_BEAMS; z += stepLen) {
          at(Math.min(end, z + stepLen), this.q);
          this.beams.setMatrixAt(nBeam, this.span(this.p, this.q, d.quaternion, moving ? 0.03 : ns.holdActive ? 0.022 : 0.017));
          this.beams.setColorAt(nBeam++, this.c.clone().multiplyScalar(fade(z)));
          this.p.copy(this.q);
        }
        const rel = releaseDir(n);
        const tail = (n.time + dur) * speed - rider;
        if (rel && tail > -0.5 && tail < VIEW && !dead) {
          const beat = 0.6 + 0.4 * Math.sin(t * 12);
          const fin = judge.where(ns, n.time + dur);
          for (let k = 0; k < 3; k++) chevron(fin.x + (rel === 'left' ? -1 : rel === 'right' ? 1 : 0) * k * 0.17, fin.y + (rel === 'up' ? 1 : 0) * k * 0.17, Math.max(0, tail), rel, (1 - k * 0.25) * beat, lane);
        }
      }

      // The note itself
      if ((ns.hit && !ns.holdActive) || (dead && dist < -0.6) || dist < -2.2) continue;
      const open = Math.min(1, Math.max(0.01, (VIEW - dist) / 6));
      const gone = dead || dist < -0.25 ? clamp01(1 + (dist + 0.25) / 1.4) : 1; // shrinks away as it goes by
      const inHand = hand?.seen && (ns.holdActive || ns.pulling);
      if (inHand) S.spot(hand!.pos.x, hand!.pos.y, -hand!.pos.z + 0.04, d.position, d.quaternion);
      else S.spot(S.laneX(lane), y, ns.holdActive || ns.pulling ? 0 : dist, d.position, d.quaternion);
      const size = open * gone * (n.type === 'accent' ? 1.18 : 1);
      d.scale.setScalar(size);

      // Light behind it, and a pool of it on the road so height is easy to read
      if (nGlow < MAX && !dead) {
        const power = (n.type === 'accent' ? 1.4 : 1) * fade(Math.max(0, dist)) * gone;
        this.p.copy(d.position);
        d.position.add(this.q.set(0, 0, -0.06).applyQuaternion(d.quaternion));
        d.scale.setScalar(size * 1.05);
        d.updateMatrix();
        this.glows.setMatrixAt(nGlow, d.matrix);
        this.glows.setColorAt(nGlow, this.c.copy(color).multiplyScalar(power));
        S.spot(S.laneX(lane), -0.83, Math.max(0.3, dist), d.position, this.quat);
        d.updateMatrix();
        this.shadows.setMatrixAt(nGlow, d.matrix);
        this.shadows.setColorAt(nGlow++, this.c.multiplyScalar(0.7));
        d.position.copy(this.p);
        d.scale.setScalar(size);
      }

      const mic = isHold(n) && slideTarget(n) === undefined;
      if (mic && !inHand && !ns.holdActive) {
        // Coming in: a circle to hit.
        d.updateMatrix();
        circle(S.laneX(lane), y, dist, size * 1.15, this.c.copy(color).multiplyScalar(dead ? 0.25 : 1.1));
        continue;
      }
      if (mic) {
        if (nMic < MAX) {
          d.quaternion.multiply(this.quat.setFromAxisAngle(Z, inHand ? 0 : Math.sin(t * 2 + i) * 0.12 - 0.12));
          d.scale.setScalar(size * (inHand ? 1.25 : 1.7));
          d.updateMatrix();
          this.mics.setMatrixAt(nMic, d.matrix);
          this.mics.setColorAt(nMic++, this.c.copy(color).multiplyScalar(dead ? 0.25 : ns.holdActive ? 1.3 : 1));
        }
        continue;
      }
      d.updateMatrix();
      // Swipes and catches are a block with their arrow inside, nothing streaming off them.
      const dir = noteDir(n);
      this.notes.put(d.matrix, lane, dir ? ARROW + ANGLE[dir] : level, (n.type === 'accent' ? 0.55 : 0.1) + (inHand ? 0.5 : 0), dead ? 0.3 : 1);
    }
    this.notes.commit();
    this.commit(this.mics, nMic);
    this.commit(this.circles, nCircle);
    this.commit(this.mines, nMine);
    this.commit(this.beams, nBeam);
    this.commit(this.glows, nGlow);
    this.commit(this.shadows, nGlow);
    this.commit(this.chevrons, nChev);

    // Halves
    for (const h of this.pieces) {
      const age = t - h.born;
      if (age < 0 || age > HALF_LIFE) continue;
      const k = age / HALF_LIFE;
      d.position.set(h.x + h.vx * age, h.py + h.vy * age - 2.2 * age * age, -0.05 - age * 0.9);
      d.rotation.set(-age * 2, h.nx * h.side * age * 2.5, h.spin * age);
      d.scale.setScalar(1 - k * k);
      d.updateMatrix();
      this.halves.put(d.matrix, h.lane, h.arrow || h.y / LEVELS[2], 0.2 * (1 - k), 1, h.nx, h.ny, h.side, 1 - k * 0.6);
    }
    this.halves.commit();

    // Shockwaves and the streak along the cut
    let nr = 0, nl = 0;
    for (const f of this.fx) {
      const k = (t - f.born) / 0.32;
      if (k < 0 || k >= 1) continue;
      d.position.set(f.x, f.y, -0.06);
      d.rotation.set(0, 0, 0);
      d.scale.setScalar(0.4 + (1 - (1 - k) * (1 - k)) * 0.9);
      d.updateMatrix();
      this.rings.setMatrixAt(nr, d.matrix);
      this.rings.setColorAt(nr++, this.c.copy(S.laneColors[f.lane]).lerp(S.light, 0.3).multiplyScalar(1 - k));
      if (!f.cut || k > 0.6) continue;
      d.rotation.set(0, 0, f.angle);
      d.scale.set(1 - k * 1.4, 0.7 + k * 0.6, 1);
      d.updateMatrix();
      this.slashes.setMatrixAt(nl, d.matrix);
      this.slashes.setColorAt(nl++, this.c.copy(S.light).multiplyScalar(1 - k / 0.6));
    }
    this.commit(this.rings, nr);
    this.commit(this.slashes, nl);

    // Sector frames: barely there until a lane wants a hand in it
    for (let l = 0; l < 3; l++) {
      this.gateLevel[l] += (want[l] - this.gateLevel[l]) * Math.min(1, dt * 12);
      this.gates[l].material.opacity = 0.16 + 0.7 * this.gateLevel[l];
    }

    let nf = 0;
    bodies.forEach((b, i) => {
      this.trail(i, b);
      if (b.isHand || !b.seen || nf >= 2) return;
      d.position.copy(b.pos);
      d.rotation.set(0, 0, 0);
      d.scale.setScalar(1);
      d.updateMatrix();
      this.fists.setMatrixAt(nf, d.matrix);
      this.fists.setColorAt(nf++, S.laneColors[i < 2 ? 0 : 2]);
    });
    this.commit(this.fists, nf);
  }

  /** Light left behind by a moving hand: longer and brighter the faster it goes. */
  private trail(i: number, b: Body) {
    const tr = this.trails[i];
    if (!tr) return;
    if (!b.seen) { tr.a.length = tr.b.length = tr.heat.length = 0; tr.mesh.visible = false; return; }
    const tip = new THREE.Vector3(), base = new THREE.Vector3();
    if (b.isHand) { tip.copy(b.points[1]); base.copy(b.points[3]); }
    else { tip.copy(b.pos).y += 0.05; base.copy(b.pos).y -= 0.05; }
    tr.a.unshift(tip);
    tr.b.unshift(base);
    tr.heat.unshift(clamp01((b.vel.length() - 0.6) / 2.2));
    if (tr.a.length > TRAIL) { tr.a.pop(); tr.b.pop(); tr.heat.pop(); }
    tr.mesh.visible = tr.heat.some((h) => h > 0.02);
    if (!tr.mesh.visible) return;
    const pos = tr.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = tr.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const c = this.c.copy(this.s.laneColors[i < 2 ? 0 : 2]).lerp(this.s.light, 0.25);
    for (let k = 0; k < TRAIL; k++) {
      const j = Math.min(k, tr.a.length - 1), h = tr.heat[j] * Math.pow(1 - k / (TRAIL - 1), 1.5);
      pos.setXYZ(k * 2, tr.a[j].x, tr.a[j].y, tr.a[j].z);
      pos.setXYZ(k * 2 + 1, tr.b[j].x, tr.b[j].y, tr.b[j].z);
      col.setXYZ(k * 2, c.r * h, c.g * h, c.b * h);
      col.setXYZ(k * 2 + 1, c.r * h * 0.25, c.g * h * 0.25, c.b * h * 0.25);
    }
    pos.needsUpdate = col.needsUpdate = true;
  }

  /** Stretch a unit tube from `a` to `b`. */
  private span(a: THREE.Vector3, b: THREE.Vector3, facing: THREE.Quaternion, r: number): THREE.Matrix4 {
    const x = new THREE.Vector3(r, 0, 0).applyQuaternion(facing), y = new THREE.Vector3(0, r, 0).applyQuaternion(facing);
    return this.m.set(x.x, y.x, a.x - b.x, (a.x + b.x) / 2, x.y, y.y, a.y - b.y, (a.y + b.y) / 2, x.z, y.z, a.z - b.z, (a.z + b.z) / 2, 0, 0, 0, 1);
  }

  private commit(m: THREE.InstancedMesh, n: number) {
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.ahead.removeFromParent();
    this.near.removeFromParent();
    for (const t of [this.notes, this.halves]) t.mesh.geometry.dispose();
    for (const o of this.owned) o.dispose();
  }
}

/** A stage microphone, standing up, centred where a hand would take it. */
function micGeometry(): THREE.BufferGeometry {
  const profile: [number, number][] = [[0, -0.17], [0.016, -0.168], [0.019, -0.15], [0.026, 0.02], [0.034, 0.032], [0.04, 0.036], [0.04, 0.05], [0.048, 0.056]];
  for (let i = 0; i <= 8; i++) { const a = (-0.25 + (i / 8) * 0.75) * Math.PI; profile.push([Math.max(0, Math.cos(a) * 0.058), 0.1 + Math.sin(a) * 0.058]); }
  const g = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 20);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    col.fill(y > 0.055 ? 1 : y > 0.03 ? 0.75 : 0.28, i * 3, i * 3 + 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * The mic: a grille head lit from inside in its lane's colour, a neon band,
 * and a dark handle with a coloured rim, so it reads at a glance as a mic
 * and as that lane.
 */
function makeMicMaterial(light: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uLight: { value: light } },
    vertexShader: /* glsl */ `
      varying vec3 vP, vN, vV, vCol;
      void main() {
        vP = position;
        vCol = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #endif
        vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight;
      varying vec3 vP, vN, vV, vCol;
      void main() {
        vec3 n = normalize(vN), v = normalize(vV);
        float facing = max(0.0, dot(n, v));
        float rim = pow(1.0 - facing, 2.5);
        float spec = pow(max(0.0, dot(reflect(-v, n), normalize(vec3(0.3, 0.8, 0.5)))), 24.0);
        vec3 col;
        if (vP.y > 0.056) {
          // Grille: a mesh of bright wire over a glowing core.
          float ang = atan(vP.z, vP.x) * 9.0 / 3.14159265;
          float wire = max(smoothstep(0.82, 0.95, abs(fract(ang) * 2.0 - 1.0)), smoothstep(0.82, 0.95, abs(fract(vP.y * 70.0) * 2.0 - 1.0)));
          vec3 core = vCol * (1.1 + 0.4 * facing);
          col = mix(core, mix(uLight, vCol, 0.3) * (0.9 + spec), wire);
        } else if (vP.y > 0.03) {
          col = mix(vCol, uLight, 0.25) * 1.6; // the band
        } else {
          col = vec3(0.07) + vec3(0.25) * spec + vCol * (0.15 + 1.1 * rim); // handle
        }
        col += vCol * rim * 0.5;
        gl_FragColor = vec4(col, 1.0);
      }`,
    toneMapped: false,
  });
}

/** A bold single chevron with a dark outline, so it shows up against bright art and glow. */
function makeArrowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const path = () => { ctx.beginPath(); ctx.moveTo(40, 170); ctx.lineTo(128, 72); ctx.lineTo(216, 170); };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  path();
  ctx.lineWidth = 70;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.stroke();
  path();
  ctx.lineWidth = 40;
  ctx.strokeStyle = '#ffffff';
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = 14;
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A hold's circle: a neon ring in the lane colour round a dark disc, with a bright centre to aim at. */
function makeCircleMaterial(light: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uLight: { value: light } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vCol;
      void main() {
        vUv = position.xy / 0.2;
        vCol = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight;
      varying vec2 vUv;
      varying vec3 vCol;
      void main() {
        float r = length(vUv);
        float ring = smoothstep(0.7, 0.78, r) * (1.0 - smoothstep(0.93, 1.0, r));
        float edge = smoothstep(0.62, 0.7, r) * (1.0 - smoothstep(0.7, 0.74, r));
        float dot = 1.0 - smoothstep(0.16, 0.22, r);
        vec3 col = vCol * 0.22;
        col = mix(col, vec3(0.01), edge);
        col = mix(col, mix(vCol, uLight, 0.25) * 1.5, ring);
        col = mix(col, mix(vCol, uLight, 0.6) * 1.6, dot);
        if (r > 1.0) discard;
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

/** A spiked ball: an icosahedron with its twelve points pulled out. */
function mineGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.12, 1);
  const tips = new THREE.IcosahedronGeometry(1, 0).getAttribute('position');
  const dirs: THREE.Vector3[] = [];
  for (let i = 0; i < tips.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(tips, i).normalize();
    if (!dirs.some((d) => d.dot(v) > 0.999)) dirs.push(v);
  }
  const pos = g.getAttribute('position'), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (dirs.some((d) => d.dot(v.clone().normalize()) > 0.999)) v.multiplyScalar(1.75);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

