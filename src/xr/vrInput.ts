// ═══════════════════════════════════════════════════════════════
//  PIM VR — strikes
//  Each controller holds a mallet; with hand tracking the index
//  fingertip is the striker. A strike fires when a striker moves
//  through a lane's hit zone fast enough, and its direction (8-way,
//  in the plane facing the player) is what swipe notes check, so a
//  "swipe up" note is cleared by slashing up through it.
//
//  Flat preview: A/S/D or J/K/L, the arrow keys, or tapping a lane.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import type { StrikeDir, SwipeDir } from './vrEngine';
import { LANE_HALF, type VRStage } from './vrScene';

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
  isHand: boolean;
  connected: boolean;
}

const STRIKE_SPEED = 0.9; // m/s through the zone to count as a hit
const REARM_SPEED = 0.35;
const DIR_MIN_SPEED = 0.6; // in-plane speed needed for a strike to have a direction
const REFIRE_MS = 70;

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

  /** Fired for controller buttons: trigger ('select') and grip ('squeeze'). */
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

      const gripStriker: Striker = this.makeStriker(grip, new THREE.Vector3(0, -0.02, -0.2), false);
      const handStriker: Striker = this.makeStriker(hand, new THREE.Vector3(), true);
      this.strikers.push(gripStriker, handStriker);

      const controller = renderer.xr.getController(i);
      stage.scene.add(controller);
      const onConnected = (e: { data?: XRInputSource }) => {
        const src = e.data;
        const isHand = !!src?.hand;
        gripStriker.connected = !isHand;
        handStriker.connected = isHand;
        gripStriker.gamepad = src?.gamepad ?? null;
        mallet.visible = !isHand;
      };
      const onDisconnected = () => {
        gripStriker.connected = false;
        handStriker.connected = false;
        gripStriker.gamepad = null;
      };
      const onSelect = () => this.onButton?.('select', i);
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

  private makeStriker(space: THREE.Object3D, tip: THREE.Vector3, isHand: boolean): Striker {
    return {
      space, tip, isHand,
      prev: new THREE.Vector3(), vel: new THREE.Vector3(), hasPrev: false,
      armed: [true, true, true], lastFire: 0, inLane: -1, inHoldLane: -1,
      gamepad: null, connected: false,
    };
  }

  private buildMallet(color: THREE.Color): THREE.Object3D {
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.011, 0.19, 10),
      new THREE.MeshLambertMaterial({ color: 0x1a1a22 }),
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

  /** Lanes currently held by any striker, key or finger (for holds). */
  held(): boolean[] {
    const h = [this.keyHeld[0] || this.pointerHeld[0], this.keyHeld[1] || this.pointerHeld[1], this.keyHeld[2] || this.pointerHeld[2]];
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
      if (!s.connected || !s.space.visible) { s.hasPrev = false; s.inLane = -1; s.inHoldLane = -1; return; }
      let point: THREE.Object3D = s.space;
      if (s.isHand) {
        const joints = (s.space as THREE.Object3D & { joints?: Record<string, THREE.Object3D> }).joints;
        const tip = joints?.['index-finger-tip'];
        if (!tip || !tip.visible) { s.hasPrev = false; s.inLane = -1; s.inHoldLane = -1; return; }
        point = tip;
      }
      this.world.copy(s.tip);
      point.localToWorld(this.world);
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
    return out;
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
