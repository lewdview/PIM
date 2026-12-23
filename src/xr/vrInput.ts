// ═══════════════════════════════════════════════════════════════
//  PIM VR — strikes
//  Each controller holds a mallet; put the controllers down and bare
//  hands take over, where a slap, a tap or a slash all count. A strike
//  fires when a striker moves through a lane's hit zone fast enough, and its direction (8-way,
//  in the plane facing the player) is what swipe notes check, so a
//  "swipe up" note is cleared by slashing up through it.
//
//  Flat preview: A/S/D or J/K/L, the arrow keys, or tapping a lane.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import type { StrikeDir, SwipeDir } from './vrEngine';
import { HandView, type HandJoints } from './vrHands';
import { LANE_HALF, type VRStage } from './vrScene';
import type { Body } from './vrSlice';

export interface Strike {
  lane: number;
  dir: StrikeDir;
  /** Which striker, so the caller can buzz the right hand. */
  source: number;
  speed: number;
}

interface Striker {
  space: THREE.Object3D;
  /** Offset of the striking point in the space's local frame. */
  tip: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  hasPrev: boolean;
  armed: boolean[];
  lastFire: number;
  inLane: number;
  inHoldLane: number;
  gamepad: Gamepad | null;
  connected: boolean;
  /** Set for bare hands, which strike with several points instead of one tip. */
  hand: HandState | null;
}

/** What a bare hand hits with: fingertips for taps and flicks, knuckles for a slap. */
const HAND_POINTS = ['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'middle-finger-phalanx-proximal'];

interface HandState {
  view: HandView;
  /** `on` is false while tracking has no pose for that joint, e.g. one finger hiding another. */
  points: { pos: THREE.Vector3; vel: THREE.Vector3; on: boolean }[];
  /** Time since tracking last delivered a new pose; it runs slower than the display. */
  stale: number;
  lastSeen: number;
  pinching: boolean;
  pinchedAt: number;
  /** This pinch was part of a two-handed hold, so letting go is not a click. */
  spent: boolean;
}

const STRIKE_SPEED = 0.9; // m/s through the zone to count as a hit
const REARM_SPEED = 0.35;
const DIR_MIN_SPEED = 0.6; // in-plane speed needed for a strike to have a direction
const REFIRE_MS = 70;

// Bare hands: tracking smooths fast motion, so the same swing reads slower than
// it would on a controller.
const HAND_STRIKE_SPEED = 0.7;
const HAND_REARM_SPEED = 0.3;
const HAND_LOST_MS = 200; // a hold survives the cameras losing a hand this long
const PINCH_ON = 0.018; // metres between thumb and index tips
const PINCH_OFF = 0.035;
const PINCH_CLICK_MS = 600;
const BOTH_PINCH_MS = 1000;

function dirFromVelocity(vx: number, vy: number): SwipeDir | null {
  if (Math.hypot(vx, vy) < DIR_MIN_SPEED) return null;
  const a = Math.atan2(vy, vx); // 0 = right, +pi/2 = up
  const oct = Math.round(a / (Math.PI / 4));
  switch ((oct + 8) % 8) {
    case 0: return 'right';
    case 1: return 'up-right';
    case 2: return 'up';
    case 3: return 'up-left';
    case 4: return 'left';
    case 5: return 'down-left';
    case 6: return 'down';
    default: return 'down-right';
  }
}

export class VRInput {
  private strikers: Striker[] = [];
  private stage: VRStage;
  private local = new THREE.Vector3();
  private world = new THREE.Vector3();
  private keyHeld = [false, false, false];
  private pointerHeld = [false, false, false];
  private queued: Strike[] = [];
  private cleanup: (() => void)[] = [];
  private mallets: THREE.Object3D[] = [];
  /** Every hand and controller this frame, for Slice. Same order as the strikers. */
  readonly bodies: Body[] = [];
  /** Slice: controllers are fists, not mallets, and lanes aren't struck. */
  slicing = false;
  private bothSince = 0;

  /**
   * Trigger ('select') and grip ('squeeze'). With bare hands a quick pinch is
   * the trigger and pinching both hands for a second is the grip.
   */
  onButton: ((kind: 'select' | 'squeeze', source: number) => void) | null = null;

  constructor(renderer: THREE.WebGLRenderer, stage: VRStage, flatCanvas: HTMLCanvasElement) {
    this.stage = stage;

    for (let i = 0; i < 2; i++) {
      const grip = renderer.xr.getControllerGrip(i);
      const hand = renderer.xr.getHand(i);
      stage.scene.add(grip, hand);

      const mallet = this.buildMallet(stage.laneColors[i === 0 ? 0 : 2]);
      grip.add(mallet);
      this.mallets.push(mallet);

      const gripStriker: Striker = this.makeStriker(grip, new THREE.Vector3(0, -0.02, -0.2));
      const handStriker: Striker = this.makeStriker(hand, new THREE.Vector3());
      const view = new HandView(stage.scene, stage.laneColors[i === 0 ? 0 : 2]);
      handStriker.hand = {
        view, points: HAND_POINTS.map(() => ({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), on: false })),
        stale: 0, lastSeen: 0, pinching: false, pinchedAt: 0, spent: false,
      };
      this.strikers.push(gripStriker, handStriker);
      for (const s of [gripStriker, handStriker]) {
        const n = s.hand ? HAND_POINTS.length : 1;
        const vecs = () => Array.from({ length: n }, () => new THREE.Vector3());
        this.bodies.push({ id: this.bodies.length, seen: false, isHand: !!s.hand, pos: new THREE.Vector3(), vel: new THREE.Vector3(), points: vecs(), prev: vecs() });
      }

      const controller = renderer.xr.getController(i);
      stage.scene.add(controller);
      const onConnected = (e: { data?: XRInputSource }) => {
        const src = e.data;
        const isHand = !!src?.hand;
        gripStriker.connected = !isHand;
        handStriker.connected = isHand;
        gripStriker.gamepad = src?.gamepad ?? null;
        mallet.visible = !isHand;
        if (src?.handedness === 'left' || src?.handedness === 'right') view.setColor(stage.laneColors[src.handedness === 'left' ? 0 : 2]);
      };
      const onDisconnected = () => {
        gripStriker.connected = false;
        handStriker.connected = false;
        gripStriker.gamepad = null;
        mallet.visible = false;
      };
      // Hands also send 'select' on a pinch, but pollPinch reads those itself.
      const onSelect = () => { if (!handStriker.connected) this.onButton?.('select', i); };
      const onSqueeze = () => this.onButton?.('squeeze', i);
      // three's event map types `data` loosely; the listeners only read it.
      grip.addEventListener('connected', onConnected as never);
      grip.addEventListener('disconnected', onDisconnected as never);
      controller.addEventListener('selectstart', onSelect as never);
      controller.addEventListener('squeezestart', onSqueeze as never);
      this.cleanup.push(() => {
        grip.removeEventListener('connected', onConnected as never);
        grip.removeEventListener('disconnected', onDisconnected as never);
        controller.removeEventListener('selectstart', onSelect as never);
        controller.removeEventListener('squeezestart', onSqueeze as never);
        stage.scene.remove(grip, hand, controller);
        view.dispose();
      });
    }

    // Keyboard (flat preview)
    const KEYS: Record<string, number> = { a: 0, s: 1, d: 2, j: 0, k: 1, l: 2, arrowleft: 0, arrowdown: 1, arrowup: 1, arrowright: 2 };
    const down = (e: KeyboardEvent) => {
      const lane = KEYS[e.key.toLowerCase()];
      if (lane === undefined || e.repeat) return;
      e.preventDefault();
      this.keyHeld[lane] = true;
      this.queued.push({ lane, dir: undefined, source: -1, speed: 2 });
    };
    const up = (e: KeyboardEvent) => {
      const lane = KEYS[e.key.toLowerCase()];
      if (lane !== undefined) this.keyHeld[lane] = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);

    // Tap a lane (flat preview): left / middle / right third of the screen.
    const pointerLane = new Map<number, number>();
    const pdown = (e: PointerEvent) => {
      const r = flatCanvas.getBoundingClientRect();
      const lane = Math.max(0, Math.min(2, Math.floor(((e.clientX - r.left) / r.width) * 3)));
      pointerLane.set(e.pointerId, lane);
      this.pointerHeld[lane] = true;
      this.queued.push({ lane, dir: undefined, source: -1, speed: 2 });
    };
    const pup = (e: PointerEvent) => {
      const lane = pointerLane.get(e.pointerId);
      pointerLane.delete(e.pointerId);
      if (lane !== undefined && ![...pointerLane.values()].includes(lane)) this.pointerHeld[lane] = false;
    };
    flatCanvas.addEventListener('pointerdown', pdown);
    window.addEventListener('pointerup', pup);
    window.addEventListener('pointercancel', pup);

    this.cleanup.push(() => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      flatCanvas.removeEventListener('pointerdown', pdown);
      window.removeEventListener('pointerup', pup);
      window.removeEventListener('pointercancel', pup);
    });
  }

  private makeStriker(space: THREE.Object3D, tip: THREE.Vector3): Striker {
    return {
      space, tip, hand: null,
      prev: new THREE.Vector3(), vel: new THREE.Vector3(), hasPrev: false,
      armed: [true, true, true], lastFire: 0, inLane: -1, inHoldLane: -1,
      gamepad: null, connected: false,
    };
  }

  private buildMallet(color: THREE.Color): THREE.Object3D {
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.011, 0.19, 10),
      new THREE.MeshBasicMaterial({ color: 0x3a3a46 }),
    );
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, -0.01, -0.1);
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.03, 16, 12),
      new THREE.MeshBasicMaterial({ color, toneMapped: false }),
    );
    head.position.set(0, -0.02, -0.2);
    g.add(shaft, head);
    g.visible = false;
    return g;
  }

  /** Lanes held by a key or a finger on the screen. */
  keysHeld(): boolean[] {
    return [this.keyHeld[0] || this.pointerHeld[0], this.keyHeld[1] || this.pointerHeld[1], this.keyHeld[2] || this.pointerHeld[2]];
  }

  /** Lanes currently held by any striker, key or finger (for holds). */
  held(): boolean[] {
    const h = this.keysHeld();
    for (const s of this.strikers) if (s.connected && s.inHoldLane >= 0) h[s.inHoldLane] = true;
    return h;
  }

  /**
   * Sample strikers in stage space and return strikes since the last frame.
   * Call once per frame after the XR poses update.
   */
  poll(dt: number, nowMs: number): Strike[] {
    const out = this.queued;
    this.queued = [];
    const stage = this.stage.stage;
    stage.updateMatrixWorld();

    this.strikers.forEach((s, idx) => {
      if (s.hand) { this.pollHand(s, s.hand, idx, dt, nowMs, out); return; }
      if (!s.connected || !s.space.visible) { s.hasPrev = false; s.inLane = -1; s.inHoldLane = -1; return; }
      this.world.copy(s.tip);
      s.space.localToWorld(this.world);
      this.local.copy(this.world);
      stage.worldToLocal(this.local);

      if (s.hasPrev && dt > 0) {
        const raw = this.local.clone().sub(s.prev).divideScalar(dt);
        s.vel.lerp(raw, 0.6);
      }
      s.prev.copy(this.local);
      s.hasPrev = true;

      const { x, y, z } = this.local;
      const speed = s.vel.length();

      // Hit zone: a box over each pad. Hold zone: a looser box.
      let lane = -1, holdLane = -1;
      for (let l = 0; l < 3; l++) {
        const dx = Math.abs(x - this.stage.laneX(l));
        if (dx < LANE_HALF && y > -0.16 && y < 0.36 && z > -0.36 && z < 0.26) lane = l;
        if (dx < LANE_HALF + 0.06 && y > -0.22 && y < 0.55 && z > -0.6 && z < 0.4) holdLane = l;
      }
      s.inHoldLane = holdLane;

      // Re-arm a lane once the striker leaves it or slows right down.
      for (let l = 0; l < 3; l++) if (l !== lane || speed < REARM_SPEED) s.armed[l] = true;
      s.inLane = lane;

      if (lane >= 0 && s.armed[lane] && speed > STRIKE_SPEED && nowMs - s.lastFire > REFIRE_MS) {
        out.push({ lane, dir: dirFromVelocity(s.vel.x, s.vel.y), source: idx, speed });
      }
    });
    this.pollPinch(nowMs);
    if (this.slicing) {
      this.pollBodies(dt);
      for (const m of this.mallets) m.visible = false;
      return out.filter((k) => k.source < 0);
    }
    return out;
  }

  private pollBodies(dt: number) {
    this.strikers.forEach((s, i) => {
      const b = this.bodies[i];
      const was = b.seen;
      if (s.hand) {
        const on = s.hand.points.filter((p) => p.on);
        b.seen = s.connected && on.length > 0;
        if (!b.seen) return;
        b.pos.set(0, 0, 0);
        b.vel.set(0, 0, 0);
        for (const p of on) { b.pos.addScaledVector(p.pos, 1 / on.length); b.vel.addScaledVector(p.vel, 1 / on.length); }
        s.hand.points.forEach((p, k) => {
          b.prev[k].copy(b.points[k]);
          b.points[k].copy(p.on ? p.pos : b.pos);
          if (!was) b.prev[k].copy(b.points[k]);
        });
      } else {
        b.seen = s.connected && s.space.visible;
        if (!b.seen) return;
        const p = this.stage.stage.worldToLocal(s.space.getWorldPosition(this.world));
        b.prev[0].copy(was ? b.pos : p);
        if (was && dt > 0) b.vel.lerp(this.local.copy(p).sub(b.pos).divideScalar(dt), 0.6);
        else b.vel.set(0, 0, 0);
        b.pos.copy(p);
        b.points[0].copy(p);
      }
    });
  }

  /** Back to Ride: give connected controllers their mallets again. */
  setSlicing(on: boolean) {
    this.slicing = on;
    this.strikers.forEach((s, i) => { if (!s.hand) this.mallets[i / 2].visible = !on && s.connected; });
  }

  /** True while bare hands are what the player is using. */
  get usingHands(): boolean {
    return this.strikers.some((s) => s.hand && s.connected);
  }

  /**
   * A hand is one striker however many fingers land: the middle of the hand
   * picks the lane, so a wide slap can't set off its neighbour, and whichever
   * point is moving fastest inside the zone decides speed and direction.
   */
  private pollHand(s: Striker, h: HandState, idx: number, dt: number, nowMs: number, out: Strike[]) {
    const joints = s.connected ? (s.space as THREE.Object3D & { joints?: HandJoints }).joints ?? null : null;
    const seen = !!joints && s.space.visible && HAND_POINTS.some((n) => joints[n]?.visible);
    h.view.update(seen ? joints : null, dt);
    if (!seen) {
      for (const p of h.points) p.on = false;
      h.stale = 0;
      s.inLane = -1;
      if (!s.connected || nowMs - h.lastSeen > HAND_LOST_MS) s.inHoldLane = -1;
      return;
    }
    h.lastSeen = nowMs;

    // Between tracking updates the pose repeats; measuring then would read as a stop.
    h.stale += dt;
    const now = HAND_POINTS.map((n) => (joints[n]?.visible ? this.stage.stage.worldToLocal(joints[n]!.getWorldPosition(new THREE.Vector3())) : null));
    const moved = now.some((p, i) => p && (!h.points[i].on || p.distanceToSquared(h.points[i].pos) > 1e-10));
    if (moved || h.stale > 0.1) {
      now.forEach((p, i) => {
        const q = h.points[i];
        // A point that has just come back has no history, so it starts from rest.
        if (p && q.on) q.vel.lerp(this.local.copy(p).sub(q.pos).divideScalar(h.stale), 0.65);
        else q.vel.set(0, 0, 0);
        if (p) q.pos.copy(p);
      });
      h.stale = 0;
    }
    now.forEach((p, i) => { h.points[i].on = !!p; });

    const points = h.points.filter((p) => p.on);
    const x = points.reduce((sum, p) => sum + p.pos.x, 0) / points.length;
    let lane = -1, holdLane = -1, speed = 0, top = 0;
    let best = points[0];
    for (const p of points) top = Math.max(top, p.vel.length());
    for (let l = 0; l < 3; l++) {
      const dx = Math.abs(x - this.stage.laneX(l));
      if (dx < LANE_HALF + 0.07 && points.some(({ pos: { y, z } }) => y > -0.25 && y < 0.5 && z > -0.6 && z < 0.4)) holdLane = l;
      if (dx >= LANE_HALF + 0.01) continue;
      for (const p of points) {
        const { y, z } = p.pos;
        if (y < -0.18 || y > 0.3 || z < -0.38 || z > 0.28) continue;
        const v = p.vel.length();
        if (lane !== l || v > speed) { lane = l; speed = v; best = p; }
      }
    }
    s.inLane = lane;
    s.inHoldLane = holdLane;
    for (let l = 0; l < 3; l++) if (l !== lane || top < HAND_REARM_SPEED) s.armed[l] = true;
    if (lane >= 0 && s.armed[lane] && speed > HAND_STRIKE_SPEED && nowMs - s.lastFire > REFIRE_MS) {
      out.push({ lane, dir: dirFromVelocity(best.vel.x, best.vel.y), source: idx, speed });
    }
  }

  /** Pinches stand in for buttons. A click counts on release, so a two-handed hold is never also a click. */
  private pollPinch(nowMs: number) {
    const hands = this.strikers.filter((s) => s.hand);
    for (const s of hands) {
      const h = s.hand!;
      const joints = (s.space as THREE.Object3D & { joints?: HandJoints }).joints;
      const a = joints?.['thumb-tip'], b = joints?.['index-finger-tip'];
      if (!s.connected || !s.space.visible || !a?.visible || !b?.visible) { h.pinching = false; continue; }
      const gap = a.position.distanceTo(b.position);
      if (!h.pinching && gap < PINCH_ON) { h.pinching = true; h.pinchedAt = nowMs; h.spent = false; }
      else if (h.pinching && gap > PINCH_OFF) {
        h.pinching = false;
        if (!h.spent && nowMs - h.pinchedAt < PINCH_CLICK_MS) this.onButton?.('select', this.strikers.indexOf(s));
      }
    }
    if (hands.length === 2 && hands.every((s) => s.hand!.pinching)) {
      for (const s of hands) s.hand!.spent = true;
      if (this.bothSince === 0) this.bothSince = nowMs;
      else if (this.bothSince > 0 && nowMs - this.bothSince > BOTH_PINCH_MS) {
        this.bothSince = -1; // once per hold
        this.onButton?.('squeeze', this.strikers.indexOf(hands[0]));
      }
    } else this.bothSince = 0;
  }

  /** The caller accepted the strike from `source`: disarm that lane until the striker leaves. */
  consume(strike: Strike, nowMs: number) {
    const s = this.strikers[strike.source];
    if (!s) return;
    s.armed[strike.lane] = false;
    s.lastFire = nowMs;
  }

  buzz(source: number, intensity: number, ms: number) {
    const s = this.strikers[source];
    s?.hand?.view.flash(intensity);
    const pad = s?.gamepad ?? this.strikers[source - 1]?.gamepad ?? null;
    const actuator = (pad as (Gamepad & { hapticActuators?: { pulse?: (v: number, d: number) => Promise<boolean> }[] }) | null)?.hapticActuators?.[0];
    try { void actuator?.pulse?.(intensity, ms); } catch { /* no haptics */ }
  }

  dispose() {
    for (const c of this.cleanup) c();
    this.cleanup = [];
    for (const m of this.mallets) m.removeFromParent();
  }
}
