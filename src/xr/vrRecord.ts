// ═══════════════════════════════════════════════════════════════
//  PIM VR — the record
//  Slice's world: a record the size of a stadium, with the song's cover on
//  its label and standing over its spindle. The ride comes in on the note
//  waves (a curtain under the track that spikes on every note) and, on
//  stage 5's drop, lands in the groove and follows it toward the label.
//  When the song ends the record plays: the label spins up and a ring of
//  light runs out across the grooves.
//
//  Stage 3 is a fork: the ride switches onto the route the song's archetype
//  picks, and the routes it didn't take hang in the sky around it as ghosts,
//  splitting off where it switches and meeting it again at the crest.
//
//  Everything here is built once per song and never moves, except the
//  cover, which turns to face the rider.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import type { Ride, RecordRoute } from './vrRide';
import { GHOST_ROUTES } from './vrRide';

const HUD_FONT = '"Anton", "Impact", "Arial Narrow", sans-serif';
const THICK = 1.4; // the record's edge, metres
const WAVE_X = 1.45; // the note-wave curtains hang under the outer rails
const WAVE_STEP = 0.5;
const WAVE_VIEW = 140;

export interface RecordLook {
  lanes: THREE.Color[];
  accent: THREE.Color;
  light: THREE.Color;
  background: THREE.Color;
  sleeve: HTMLCanvasElement | null;
  glow: THREE.Texture;
}

export interface WaveNote { time: number; holdDuration?: number }

export class RecordView {
  readonly group = new THREE.Group();
  private discMat: THREE.ShaderMaterial;
  private waveMat: THREE.ShaderMaterial | null = null;
  private ghostMat: THREE.ShaderMaterial | null = null;
  private ghosts: THREE.Mesh | null = null;
  private waves: THREE.Mesh | null = null;
  private cover = new THREE.Group();
  private coverMat: THREE.MeshBasicMaterial | null = null;
  private spin = 0;
  private center: THREE.Vector3;
  private plan: NonNullable<Ride['record']>;
  private tmpP = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private eye = new THREE.Vector3();
  private disposables: { dispose(): void }[] = [];

  constructor(ride: Ride, look: RecordLook, title: string, notes: WaveNote[]) {
    const plan = (this.plan = ride.record!);
    const R = plan.outer;
    this.center = new THREE.Vector3(plan.x, plan.y - 0.08, plan.z);

    // Label art: the cover's painting, cut round, with a lacquer ring and a spindle hole.
    const labelTex = makeLabelTexture(look.sleeve, look.accent);
    this.discMat = makeDiscMaterial(look, labelTex, R, plan.label);
    this.fitGrooves(ride);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(R, 256).rotateX(-Math.PI / 2), this.discMat);
    disc.position.copy(this.center);
    disc.renderOrder = -3;
    disc.frustumCulled = false;
    const edgeMat = new THREE.MeshBasicMaterial({ color: look.background.clone().multiplyScalar(0.35).lerp(look.accent, 0.08), fog: false, toneMapped: false, side: THREE.DoubleSide });
    const edge = new THREE.Mesh(new THREE.CylinderGeometry(R, R, THICK, 256, 1, true), edgeMat);
    edge.position.copy(this.center).setY(this.center.y - THICK / 2 - 0.01);
    edge.frustumCulled = false;
    this.group.add(disc, edge);
    this.disposables.push(labelTex, this.discMat, disc.geometry, edgeMat, edge.geometry);

    // The cover stands over the spindle on a beam of light, with the title under it.
    const size = plan.label * 1.05;
    const lift = plan.label * 0.5;
    if (look.sleeve) {
      const tex = new THREE.CanvasTexture(look.sleeve);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      this.coverMat = new THREE.MeshBasicMaterial({ map: tex, fog: false, toneMapped: false, side: THREE.DoubleSide });
      const art = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.coverMat);
      art.position.y = lift + size / 2;
      const haloMat = new THREE.MeshBasicMaterial({ map: look.glow, color: look.accent.clone().multiplyScalar(0.7), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(size * 1.9, size * 1.9), haloMat);
      halo.position.set(0, art.position.y, -size * 0.02);
      this.cover.add(halo, art);
      this.disposables.push(tex, this.coverMat, art.geometry, haloMat, halo.geometry);
    }
    if (title) {
      const titleTex = makeTitleTexture(title, look.light);
      const titleMat = new THREE.MeshBasicMaterial({ map: titleTex, transparent: true, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide });
      const w = size * 1.3;
      const words = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 6.4), titleMat);
      words.position.y = lift - w / 12.8 - size * 0.06;
      this.cover.add(words);
      this.disposables.push(titleTex, titleMat, words.geometry);
    }
    const beamMat = new THREE.MeshBasicMaterial({ map: look.glow, color: look.accent.clone().lerp(look.light, 0.3).multiplyScalar(0.55), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(plan.label * 0.22, lift * 2.2), beamMat);
    beam.position.y = lift * 0.5;
    this.cover.add(beam);
    this.disposables.push(beamMat, beam.geometry);
    this.cover.position.copy(this.center);
    this.group.add(this.cover);

    const heights = this.noteHeights(ride, notes);
    this.buildWaves(ride, look, heights);
    this.buildGhosts(ride, look, heights);
  }

  /**
   * The grooves are the ride's own path: once it lands it keeps a fixed angle
   * to the centre, so it runs along a logarithmic spiral, and every groove is
   * the same spiral turned. Along one, sign * angle + tan(a) * ln(r) holds still.
   */
  private fitGrooves(ride: Ride) {
    const p = this.plan, a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion();
    ride.frame(p.landS + 20, a, q);
    ride.frame(p.landS + 80, b, q);
    a.sub(this.center);
    b.sub(this.center);
    let turn = Math.atan2(b.z, b.x) - Math.atan2(a.z, a.x);
    if (turn > Math.PI) turn -= Math.PI * 2;
    if (turn < -Math.PI) turn += Math.PI * 2;
    const sign = Math.sign(turn) || 1;
    const close = Math.log(Math.hypot(a.x, a.z) / Math.hypot(b.x, b.z));
    const tanA = close > 1e-4 ? Math.min(40, (sign * turn) / close) : 40;
    const mid = (p.outer + p.label) / 2;
    const u = this.discMat.uniforms;
    u.uSign.value = sign;
    u.uTanA.value = tanA;
    u.uN.value = Math.max(60, Math.round((mid * Math.PI * 2) / (0.5 * tanA)));
    ride.frame(p.landS, a, q);
    this.landPsi = this.psi(a);
  }

  private landPsi = 0;
  private psi(at: THREE.Vector3): number {
    const u = this.discMat.uniforms, x = at.x - this.center.x, z = at.z - this.center.z;
    return u.uSign.value * Math.atan2(z, x) + u.uTanA.value * Math.log(Math.max(1, Math.hypot(x, z)));
  }

  /**
   * The note waves: a glowing curtain under each outer rail from the start
   * to the vinyl, spiking on every note and holding up through holds, so
   * the song's shape runs out ahead of the rider.
   */
  private noteHeights(ride: Ride, notes: WaveNote[]): Float32Array {
    const plan = this.plan, v = ride.speed;
    const s0 = ride.startS, s1 = plan.landS;
    const count = Math.max(2, Math.ceil((s1 - s0) / WAVE_STEP) + 1);
    const h = new Float32Array(count).fill(0.22);
    const at = (s: number) => Math.round((s - s0) / WAVE_STEP);
    for (const n of notes) {
      const sn = n.time * v;
      if (sn > s1 + 4) continue;
      for (let i = Math.max(0, at(sn - 2.5)); i <= Math.min(count - 1, at(sn + 2.5)); i++) {
        const d = (s0 + i * WAVE_STEP - sn) / 0.8;
        h[i] += 1.5 * Math.exp(-d * d);
      }
      const hold = (n.holdDuration ?? 0) * v;
      if (hold > 1) for (let i = Math.max(0, at(sn)); i <= Math.min(count - 1, at(sn + hold)); i++) h[i] = Math.max(h[i], 1.1);
    }
    return h;
  }

  private buildWaves(ride: Ride, look: RecordLook, h: Float32Array) {
    const plan = this.plan, v = ride.speed;
    const s0 = ride.startS, s1 = plan.landS;
    const count = h.length;
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), a = new THREE.Vector3();
    const pos = new Float32Array(count * 4 * 3), info = new Float32Array(count * 4 * 3), idx: number[] = [];
    for (let i = 0; i < count; i++) {
      const s = s0 + i * WAVE_STEP;
      ride.frame(s, p, q);
      // Under the vinyl's lip the curtain folds away.
      const k = Math.min(1, Math.max(0, (s1 - s) / (v * 1.5)));
      const height = Math.min(3.4, h[i]) * k * k;
      for (let side = 0; side < 2; side++) {
        a.set(side ? WAVE_X : -WAVE_X, -0.07, 0).applyQuaternion(q).add(p);
        const j = (i * 2 + side) * 2;
        pos.set([a.x, a.y, a.z, a.x, a.y - height, a.z], j * 3);
        info.set([0, s, side, 1, s, side], j * 3);
        if (i < count - 1) {
          const n0 = j, n1 = j + 4;
          idx.push(n0, n0 + 1, n1, n0 + 1, n1 + 1, n1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('info', new THREE.BufferAttribute(info, 3));
    g.setIndex(idx);
    this.waveMat = makeWaveMaterial(look);
    const mesh = (this.waves = new THREE.Mesh(g, this.waveMat));
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    this.group.add(mesh);
    this.disposables.push(g, this.waveMat);
  }

  /**
   * The routes not taken: each is the ride's own course pushed out sideways
   * and up by an amount that grows from nothing at the fork and shrinks back
   * to nothing at the crest, shaped like that route. They carry the same
   * note waves, and fade out wherever they come within 30 m of the ride.
   */
  private buildGhosts(ride: Ride, look: RecordLook, h: Float32Array) {
    const plan = this.plan, s0 = ride.startS;
    if (plan.forkS === null) return;
    const fork = plan.forkS, crest = plan.crestS;
    const kinds = GHOST_ROUTES.filter((r) => r !== plan.route);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), right = new THREE.Vector3(), d = new THREE.Vector3(), c = new THREE.Vector3(), a = new THREE.Vector3();
    const UP = new THREE.Vector3(0, 1, 0);
    const pos: number[] = [], info: number[] = [], vis: number[] = [], idx: number[] = [];
    const STEP = 1;
    const offset = (kind: RecordRoute, u: number, out: THREE.Vector3) => {
      const e = Math.pow(Math.sin(Math.PI * u), 1.2);
      switch (kind) {
        case 'dive': { const th = Math.PI * 2 * 2.5 * u, r = 55 * e; return out.set(Math.cos(th) * r, (Math.abs(Math.sin(th)) * 0.7 + 0.25) * r, 0); }
        case 'hills': return out.set(-80 * e, (18 + 14 * Math.sin(Math.PI * 2 * 3 * u)) * e, 0);
        case 'straight': return out.set(95 * e, 30 * e, 0);
        default: return out.set((-45 + 18 * Math.sin(Math.PI * 4 * u)) * e, 48 * e, 0);
      }
    };
    for (let g = 0; g < kinds.length; g++) {
      const steps = Math.ceil((crest - fork) / STEP);
      for (let i = 0; i <= steps; i++) {
        const s = fork + ((crest - fork) * i) / steps, u = i / steps;
        ride.frame(s, p, q);
        right.set(1, 0, 0).applyQuaternion(q).setY(0).normalize();
        offset(kinds[g], u, d);
        c.copy(p).addScaledVector(right, d.x).addScaledVector(UP, d.y);
        c.y = Math.max(4, c.y);
        const seen = Math.min(1, Math.max(0, (c.distanceTo(p) - 14) / 16));
        const wave = h[Math.min(h.length - 1, Math.max(0, Math.round((s - s0) / WAVE_STEP)))] * 1.6;
        // Each step: the ribbon's two edges, then each rail's curtain top and tip.
        const base = pos.length / 3;
        for (const side of [-1, 1]) {
          a.copy(c).addScaledVector(right, side * 1.7);
          pos.push(a.x, a.y, a.z);
          info.push(-1, s, side > 0 ? 1 : 0);
        }
        for (const side of [-1, 1]) {
          a.copy(c).addScaledVector(right, side * 1.7);
          pos.push(a.x, a.y - 0.05, a.z, a.x, a.y - 0.05 - wave, a.z);
          info.push(0, s, side > 0 ? 1 : 0, 1, s, side > 0 ? 1 : 0);
        }
        for (let k = 0; k < 6; k++) vis.push(seen);
        if (i < steps) {
          const nb = base + 6;
          idx.push(base, base + 1, nb, base + 1, nb + 1, nb);
          for (const t of [2, 4]) idx.push(base + t, base + t + 1, nb + t, base + t + 1, nb + t + 1, nb + t);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('info', new THREE.Float32BufferAttribute(info, 3));
    geo.setAttribute('vis', new THREE.Float32BufferAttribute(vis, 1));
    geo.setIndex(idx);
    this.ghostMat = makeGhostMaterial(look);
    const mesh = (this.ghosts = new THREE.Mesh(geo, this.ghostMat));
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    this.group.add(mesh);
    this.disposables.push(geo, this.ghostMat);
  }

  /**
   * `s`: where the rider is; `head`: their eye height above the track.
   * `pulse` breathes with the beat; `finish` runs 0 to 1 once the song is over.
   */
  update(ride: Ride, s: number, head: number, pulse: number, finish: number, dt: number) {
    ride.frame(s, this.tmpP, this.tmpQ);
    this.eye.set(0, head, 0).applyQuaternion(this.tmpQ).add(this.tmpP);
    const u = this.discMat.uniforms;
    (u.uEye.value as THREE.Vector3).copy(this.eye).sub(this.center);
    u.uPulse.value = pulse;
    u.uFinish.value = finish;
    u.uRider.value = Math.hypot(this.eye.x - this.center.x, this.eye.z - this.center.z);
    // Before the drop, light the groove it will land in.
    u.uPsi.value = s >= this.plan.landS ? this.psi(this.eye) : this.landPsi;
    // The record plays when the song is done: the label spins up to speed.
    this.spin += dt * (0.12 + finish * finish * 3.4);
    u.uSpin.value = this.spin;
    if (this.ghostMat) {
      this.ghostMat.uniforms.uPulse.value = pulse;
      // Ghosts fade once the ride has crested and they have all joined it.
      const show = Math.min(1, Math.max(0, (this.plan.crestS + 20 - s) / 30));
      this.ghostMat.uniforms.uShow.value = show;
      this.ghosts!.visible = show > 0; // gone after the crest: don't even rasterise them
    }
    if (this.waveMat) {
      this.waves!.visible = s < this.plan.landS + 10;
      this.waveMat.uniforms.uRider.value = s;
      this.waveMat.uniforms.uPulse.value = pulse;
    }
    this.cover.rotation.y = Math.atan2(this.eye.x - this.center.x, this.eye.z - this.center.z);
    if (this.coverMat) this.coverMat.color.setScalar(0.86 + pulse * 0.1 + Math.sin(Math.min(1, finish * 1.6) * Math.PI) * 0.5);
  }

  dispose() {
    this.group.removeFromParent();
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }
}

function makeDiscMaterial(look: RecordLook, label: THREE.Texture, R: number, labelR: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLabel: { value: label },
      uR: { value: R },
      uLabelR: { value: labelR },
      uEye: { value: new THREE.Vector3(0, 50, R) },
      uRider: { value: R },
      uLight: { value: new THREE.Vector3(-0.35, 0.55, -0.75).normalize() },
      uLane0: { value: look.lanes[0] },
      uLane1: { value: look.lanes[1] },
      uLane2: { value: look.lanes[2] },
      uAccent: { value: look.accent },
      uBg: { value: look.background },
      uPulse: { value: 0 },
      uFinish: { value: 0 },
      uSpin: { value: 0 },
      uSign: { value: 1 },
      uTanA: { value: 5 },
      uN: { value: 300 },
      uPsi: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      varying float vDist;
      void main() {
        vP = position.xz;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDist = length(mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uLabel;
      uniform float uR, uLabelR, uRider, uPulse, uFinish, uSpin, uSign, uTanA, uN, uPsi;
      uniform vec3 uEye, uLight, uLane0, uLane1, uLane2, uAccent, uBg;
      varying vec2 vP;
      varying float vDist;
      void main() {
        float r = length(vP);
        vec3 V = normalize(uEye - vec3(vP.x, 0.0, vP.y));
        vec3 col;
        if (r < uLabelR) {
          float a = -uSpin;
          vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * vP;
          col = texture2D(uLabel, q / (2.0 * uLabelR) + 0.5).rgb * (0.82 + uPulse * 0.2 + uFinish * 0.4);
        } else {
          vec2 tang = vec2(-vP.y, vP.x) / r;
          // Grooves: the ride's spiral, turned; they smooth out as they get too fine to draw.
          float psi = uSign * atan(vP.y, vP.x) + uTanA * log(r);
          float g = psi * uN / 6.2831853;
          float fw = fwidth(g);
          float groove = mix(0.5 + 0.5 * cos(g * 6.2831853), 0.5, clamp(fw * 1.4, 0.0, 1.0));
          // The gaps between tracks are smooth and catch more light.
          float bandR = (uR - uLabelR) / 6.0;
          float gap = smoothstep(0.468, 0.49, abs(fract((r - uLabelR) / bandR) - 0.5));
          float runout = 1.0 - smoothstep(uLabelR * 1.12, uLabelR * 1.22, r);
          float glossy = max(gap, runout);
          groove = mix(groove, 0.5, glossy);
          // Brushed highlight: brightest where the groove runs square to the half vector.
          vec3 H = normalize(V + uLight);
          float th = dot(tang, H.xz);
          float sinTH = sqrt(max(0.0, 1.0 - th * th));
          float spec = pow(sinTH, mix(120.0, 320.0, glossy)) * (0.6 + 0.4 * groove);
          float broad = pow(sinTH, 10.0) * 0.025;
          // The sheen carries the cover's colours around the record.
          float hue = fract(r / (uR * 0.31) + atan(vP.y, vP.x) * 0.08);
          vec3 tint = hue < 0.333 ? mix(uLane0, uLane1, hue * 3.0) : hue < 0.667 ? mix(uLane1, uLane2, hue * 3.0 - 1.0) : mix(uLane2, uLane0, hue * 3.0 - 2.0);
          tint = mix(tint, vec3(1.0), 0.22);
          vec3 vinyl = vec3(0.03, 0.03, 0.036) + uBg * 0.25;
          col = vinyl * (0.6 + 0.8 * groove) + tint * (spec * (1.25 + uPulse * 0.6) + broad) + uBg * 0.05 * (1.0 - V.y);
          // Track gaps catch a little of the sky even out of the highlight.
          col += mix(uBg, tint, 0.5) * gap * 0.05;
          // The groove the rider is in glows faintly ahead and behind them.
          // The rider's own groove, lit from under them all the way in to the label.
          float dpsi = mod(psi - uPsi + 3.14159265, 6.2831853) - 3.14159265;
          float near = exp(-abs(dpsi * r / uTanA) / 6.0);
          col += mix(uAccent, tint, 0.4) * (0.55 + 0.25 * uPulse) * near * (0.15 + 0.85 * groove * groove) * (1.0 - 0.7 * glossy);
          col += tint * 0.06 * groove;
          // The lip.
          col += uAccent * smoothstep(uR - 0.9, uR - 0.2, r) * 0.55;
        }
        // When the song is done a ring of light runs out from the label.
        float front = mix(uLabelR, uR * 1.05, uFinish);
        col += mix(uAccent, vec3(1.0), 0.35) * exp(-abs(r - front) / 2.2) * (1.0 - uFinish) * step(0.001, uFinish) * 1.6;
        col = mix(col, uBg, smoothstep(220.0, 1500.0, vDist) * 0.88);
        gl_FragColor = vec4(col, 1.0);
      }`,
    fog: false,
    toneMapped: false,
  });
}

function makeWaveMaterial(look: RecordLook): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRider: { value: 0 },
      uPulse: { value: 0 },
      uLeft: { value: look.lanes[0].clone().lerp(new THREE.Color(1, 1, 1), 0.1) },
      uRight: { value: look.lanes[2].clone().lerp(new THREE.Color(1, 1, 1), 0.1) },
      uTip: { value: look.accent.clone().lerp(look.light, 0.5) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 info;
      varying vec3 vInfo;
      void main() {
        vInfo = info;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uRider, uPulse;
      uniform vec3 uLeft, uRight, uTip;
      varying vec3 vInfo;
      void main() {
        float d = vInfo.y - uRider;
        float fade = smoothstep(-1.0, 6.0, d) * (1.0 - smoothstep(${(WAVE_VIEW * 0.45).toFixed(1)}, ${WAVE_VIEW.toFixed(1)}, d));
        if (fade <= 0.0) discard;
        float v = vInfo.x;
        vec3 c = mix(uLeft, uRight, vInfo.z);
        vec3 col = c * (0.05 + 0.16 * v) + uTip * pow(v, 16.0) * 1.8;
        gl_FragColor = vec4(col * fade * (0.8 + uPulse * 0.4), 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
  });
}

function makeGhostMaterial(look: RecordLook): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPulse: { value: 0 },
      uShow: { value: 1 },
      uLeft: { value: look.lanes[0].clone() },
      uRight: { value: look.lanes[2].clone() },
      uTip: { value: look.accent.clone().lerp(look.light, 0.5) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 info;
      attribute float vis;
      varying vec3 vInfo;
      varying float vVis;
      void main() {
        vInfo = info;
        vVis = vis;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uPulse, uShow;
      uniform vec3 uLeft, uRight, uTip;
      varying vec3 vInfo;
      varying float vVis;
      void main() {
        float k = vVis * uShow;
        if (k <= 0.001) discard;
        vec3 c = mix(uLeft, uRight, vInfo.z);
        vec3 col = vInfo.x < 0.0
          ? c * 0.22 + uTip * 0.25 * pow(abs(vInfo.z * 2.0 - 1.0), 6.0)
          : c * (0.03 + 0.08 * vInfo.x) + uTip * pow(vInfo.x, 16.0) * 1.1;
        gl_FragColor = vec4(col * k * (0.75 + uPulse * 0.4), 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
  });
}

/** The round label: the cover's painting, a lacquer ring and the spindle hole. */
function makeLabelTexture(sleeve: HTMLCanvasElement | null, accent: THREE.Color): THREE.CanvasTexture {
  const N = 1024, c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d')!;
  const mid = N / 2;
  ctx.fillStyle = `#${accent.clone().multiplyScalar(0.25).getHexString()}`;
  ctx.fillRect(0, 0, N, N);
  ctx.save();
  ctx.beginPath();
  ctx.arc(mid, mid, mid * 0.93, 0, Math.PI * 2);
  ctx.clip();
  if (sleeve) ctx.drawImage(sleeve, 0, 0, sleeve.width, sleeve.height, 0, 0, N, N);
  ctx.restore();
  ctx.lineWidth = N * 0.012;
  ctx.strokeStyle = `#${accent.getHexString()}`;
  ctx.beginPath();
  ctx.arc(mid, mid, mid * 0.94, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#060608';
  ctx.beginPath();
  ctx.arc(mid, mid, N * 0.018, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  return tex;
}

function makeTitleTexture(title: string, light: THREE.Color): THREE.CanvasTexture {
  const W = 1280, H = 200, c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const text = title.toUpperCase();
  let size = 150;
  ctx.font = `${size}px ${HUD_FONT}`;
  while (ctx.measureText(text).width > W * 0.94 && size > 40) ctx.font = `${(size -= 6)}px ${HUD_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.85)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = `#${light.clone().lerp(new THREE.Color(1, 1, 1), 0.5).getHexString()}`;
  ctx.fillText(text, W / 2, H / 2 + 6);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
