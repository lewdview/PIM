// ═══════════════════════════════════════════════════════════════
//  PIM VR — what stands beside the track
//  Built once per song from the ride's sections, then never moved. Each
//  kind of piece is one instanced draw; only the stretch around the rider
//  is uploaded each frame. Pieces are spaced on the song's beat, so the
//  world goes past in time.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import type { Ride } from './vrRide';

type Kind = 'beam' | 'ring' | 'slab' | 'shard';
interface Piece { s: number; m: THREE.Matrix4; c: THREE.Color; }

export const SCENERY_VIEW = 85;
const CLEAR = 2.4; // nothing solid comes closer to the track than this
const LIMIT: Record<Kind, number> = { beam: 440, ring: 48, slab: 200, shard: 90 };

/** Small seeded generator, so a song's course is the same every time. */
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

export class Scenery {
  readonly group = new THREE.Group();
  private pieces: Record<Kind, Piece[]> = { beam: [], ring: [], slab: [], shard: [] };
  private first: Record<Kind, number> = { beam: 0, ring: 0, slab: 0, shard: 0 };
  private meshes: Record<Kind, THREE.InstancedMesh>;
  private lastS = Infinity;
  private c = new THREE.Color();

  constructor(ride: Ride, o: { beat: number; seed: string; lanes: THREE.Color[]; accent: THREE.Color; slabTex: THREE.Texture; matcap: THREE.Texture; headroom?: number }) {
    this.build(ride, o);
    for (const k of Object.keys(this.pieces) as Kind[]) this.pieces[k].sort((a, b) => a.s - b.s);
    const light = () => new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    const mk = (k: Kind, g: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(g, m, LIMIT[k]);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color());
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    };
    this.meshes = {
      beam: mk('beam', new THREE.BoxGeometry(1, 1, 1), light()),
      ring: mk('ring', new THREE.TorusGeometry(1, 0.014, 4, 6).rotateZ(Math.PI / 6), light()),
      slab: mk('slab', new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ map: o.slabTex, toneMapped: false })),
      shard: mk('shard', new THREE.OctahedronGeometry(1, 0), new THREE.MeshMatcapMaterial({ matcap: o.matcap, flatShading: true, toneMapped: false })),
    };
  }

  private build(ride: Ride, o: { beat: number; seed: string; lanes: THREE.Color[]; accent: THREE.Color; headroom?: number }) {
    const rnd = seeded(o.seed);
    const up = o.headroom ?? 0; // lifts whatever passes overhead
    const P = new THREE.Vector3(), Q = new THREE.Quaternion(), M = new THREE.Matrix4(), L = new THREE.Matrix4();
    const pos = new THREE.Vector3(), rot = new THREE.Quaternion(), scl = new THREE.Vector3(), eul = new THREE.Euler();
    const add = (k: Kind, s: number, m: THREE.Matrix4, c: THREE.Color, gain = 1) => this.pieces[k].push({ s, m: m.clone(), c: c.clone().multiplyScalar(gain) });

    /** A piece placed in the track's own frame at distance s. */
    const onTrack = (k: Kind, s: number, x: number, y: number, size: [number, number, number], c: THREE.Color, gain = 1, spin = 0) => {
      ride.frame(s, P, Q);
      L.compose(pos.set(x, y, 0), rot.setFromEuler(eul.set(0, 0, spin)), scl.set(...size));
      add(k, s, M.compose(P, Q, scl.set(1, 1, 1)).multiply(L), c, gain);
    };
    const point = (s: number, x: number, y: number) => { ride.frame(s, P, Q); return new THREE.Vector3(x, y, 0).applyQuaternion(Q).add(P); };
    const UP = new THREE.Vector3(0, 1, 0);
    /** A bar of light from one point in the world to another. */
    const beam = (s: number, a: THREE.Vector3, b: THREE.Vector3, w: number, c: THREE.Color, gain = 1) => {
      const d = b.clone().sub(a), len = d.length();
      if (len < 1e-3) return;
      add('beam', s, M.compose(a.clone().add(b).multiplyScalar(0.5), rot.setFromUnitVectors(UP, d.divideScalar(len)), scl.set(w, len, w)), c, gain);
    };
    /** A piece standing upright on the ground beside the track. */
    const standing = (k: Kind, s: number, x: number, h: number, w: number, d: number, c: THREE.Color, gain = 1, base = ride.groundY) => {
      ride.frame(s, P, Q);
      const side = new THREE.Vector3(1, 0, 0).applyQuaternion(Q).setY(0).normalize();
      pos.copy(P).addScaledVector(side, x).setY(base + h / 2);
      add(k, s, M.compose(pos, rot.setFromAxisAngle(UP, Math.atan2(-side.z, side.x)), scl.set(w, h, d)), c, gain);
    };

    const white = new THREE.Color(1, 1, 1);
    const step = o.beat * ride.speed;

    for (const sec of ride.sections) {
      const main = o.lanes[(sec.stage - 1) % 3], second = o.lanes[sec.stage % 3];
      const over = sec.stage === 5; // the finale runs the set piece again, denser
      const s1 = sec.t1 * ride.speed;

      // A portal at the start of every stage.
      if (sec.stage > 1) {
        const s0 = sec.t0 * ride.speed;
        onTrack('ring', s0, 0, 0.5, [3.3, 3.3, 8], o.accent.clone().lerp(white, 0.35), 1.2);
        onTrack('ring', s0 + 0.5, 0, 0.5, [3.8, 3.8, 5], main, 0.8);
        onTrack('ring', s0 + 1, 0, 0.5, [4.4, 4.4, 4], second, 0.5);
      }

      for (let beat = Math.ceil(sec.t0 / o.beat - 1e-6) || 0; beat * step < s1; beat++) {
        const s = beat * step;
        const bar = beat % 4 === 0;
        const next = Math.min(s1, s + step);

        // What holds the track up.
        if (sec.kind !== 'void' && sec.kind !== 'tunnel' && beat % 2 === 0) {
          const top = point(s, 0, -0.12);
          // Only where the track is near enough upright: hung from a rolled track,
          // a post to the ground would go straight through the rider.
          const upright = new THREE.Vector3(0, 1, 0).applyQuaternion(Q).y > 0.8;
          if (upright) beam(s, top, top.clone().setY(ride.groundY), 0.07, o.accent, 0.3);
          beam(s, point(s, -0.66, -0.1), point(s, 0.66, -0.1), 0.05, o.accent, 0.4);
        }

        switch (sec.kind) {
          case 'runway':
            for (const x of [-CLEAR, CLEAR]) beam(s, point(s, x, -0.3), point(s, x, bar ? 1.9 + up : 0.35), 0.04, bar ? o.accent : main, bar ? 0.9 : 0.6);
            if (bar) beam(s, point(s, -CLEAR, 1.9 + up), point(s, CLEAR, 1.9 + up), 0.04, o.accent, 0.9);
            break;

          case 'bends':
            for (const x of [-1, 1]) {
              beam(s, point(s, x * CLEAR, 0), point(next, x * CLEAR, 0), 0.03, main, 0.7);
              if (rnd() < 0.8) standing('slab', s, x * (6 + rnd() * 14), 3 + rnd() * 9, 1.6 + rnd() * 2.6, 1.6 + rnd() * 2.6, rnd() < 0.5 ? main : second, 0.9);
            }
            if (bar) for (const x of [-CLEAR, CLEAR]) beam(s, point(s, x, -0.4), point(s, x, 1.4), 0.05, second, 0.9);
            break;

          case 'tunnel': {
            // Hexagonal ribs on the beat, joined along their corners.
            const R = over ? 2.75 : 3;
            onTrack('ring', s, 0, 0.5, [R, R, bar ? 5 : 3], bar ? o.accent : main, bar ? 1 : 0.6);
            if (over) onTrack('ring', s + step / 2, 0, 0.5, [R, R, 2.5], second, 0.4);
            for (let k = 0; k < 6; k++) {
              const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
              const x = Math.cos(a) * R, y = 0.5 + Math.sin(a) * R;
              beam(s, point(s, x, y), point(next, x, y), 0.03, k % 2 ? main : second, 0.55);
            }
            break;
          }

          case 'helix': {
            // Strands that wind around the rider.
            const strands = over ? 3 : 2, cuts = Math.max(3, Math.round(step / 1.3));
            for (let k = 0; k < strands; k++) for (let j = 0; j < cuts; j++) {
              const sa = s + (step * j) / cuts, sb = s + (step * (j + 1)) / cuts;
              if (sb > s1) break;
              const at = (d: number) => { const a = d * 0.2 + (k / strands) * Math.PI * 2; return point(d, Math.cos(a) * 2.9, 0.5 + Math.sin(a) * 2.9); };
              beam(sa, at(sa), at(sb), 0.07, o.lanes[k], 0.8);
              if (j === 0 && k === 0 && !over) beam(sa, at(sa), point(sa, -Math.cos(sa * 0.2) * 2.9, 0.5 - Math.sin(sa * 0.2) * 2.9).lerp(at(sa), 0.9), 0.03, o.accent, 0.5);
            }
            break;
          }

          case 'hills':
            // Level-meter fences that ride the swell, and an arch over each bar.
            for (let j = 0; j < 2; j++) {
              const sj = s + (step * j) / 2, h = 0.4 + 1.5 * Math.abs(Math.sin((beat + j / 2) * 0.7)) * (over ? 1.3 : 1);
              for (const x of [-CLEAR - 0.2, CLEAR + 0.2]) beam(sj, point(sj, x, -0.5), point(sj, x, h - 0.5), 0.09, x < 0 ? main : second, 0.65);
            }
            if (bar) onTrack('ring', s, 0, 0.2, [3.6, 3.6, 4], o.accent, 0.8);
            break;

          case 'matrix':
            // A city below and its reflection above.
            for (const x of [-1, 1]) for (let j = 0; j < (over ? 2 : 1); j++) {
              const off = x * (4.5 + rnd() * 13), h = Math.min(4 + rnd() * 8, -ride.groundY * 0.9), w = 1.2 + rnd() * 2.4, sj = s + rnd() * step;
              const c = o.lanes[Math.floor(rnd() * 3)];
              standing('slab', sj, off, h, w, w, c, 0.9);
              standing('slab', sj, off, h, w, w, c, 0.55, -ride.groundY + 2 - h);
            }
            for (const x of [-CLEAR, CLEAR]) for (const y of [-0.5, 1.7 + up]) beam(s, point(s, x, y), point(Math.min(s1, s + step * 0.6), x, y), 0.035, bar ? o.accent : main, 0.8);
            break;

          case 'void':
            // Quiet before the finale: drifting stone and a single guide light per bar.
            for (let j = 0; j < 2; j++) {
              const a = rnd() * Math.PI * 2, r = 5 + rnd() * 16, z = 0.25 + rnd() * rnd() * 1.4;
              onTrack('shard', s + rnd() * step, Math.cos(a) * r, 0.5 + Math.sin(a) * r * 0.7, [z * 0.6, z, z * 0.6], o.lanes[Math.floor(rnd() * 3)], 0.6, rnd() * 3);
            }
            if (bar) for (const x of [-CLEAR, CLEAR]) onTrack('beam', s, x, 0, [0.06, 0.06, 1.4], o.accent, 0.9);
            break;
        }
      }
    }
  }

  /** Upload the stretch of world around the rider at distance `s`. */
  update(s: number) {
    const back = s < this.lastS;
    this.lastS = s;
    for (const k of Object.keys(this.pieces) as Kind[]) {
      const list = this.pieces[k], mesh = this.meshes[k];
      if (back) this.first[k] = 0;
      while (this.first[k] < list.length && list[this.first[k]].s < s - 12) this.first[k]++;
      let n = 0;
      for (let i = this.first[k]; i < list.length && n < LIMIT[k]; i++) {
        const p = list[i];
        if (p.s > s + SCENERY_VIEW) break;
        mesh.setMatrixAt(n, p.m);
        // Light fades out by dimming; solid pieces are left to the fog.
        const f = k !== 'slab' && k !== 'shard' ? 1 - THREE.MathUtils.smoothstep(p.s - s, SCENERY_VIEW * 0.35, SCENERY_VIEW) : 1;
        mesh.setColorAt(n++, this.c.copy(p.c).multiplyScalar(f));
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  }

  dispose() {
    this.group.removeFromParent();
    for (const m of Object.values(this.meshes)) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }
  }
}
