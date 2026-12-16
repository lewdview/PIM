// ═══════════════════════════════════════════════════════════════
//  PIM VR — the player's hands
//  Tracked hands drawn as lit gloves in the lane colours: one sphere per
//  joint and one bar per bone, so a hand is two draw calls. They light up
//  when they strike, which stands in for the buzz a controller would give.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';

export type HandJoints = Partial<Record<string, THREE.Object3D & { jointRadius?: number }>>;

const FINGERS = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const BONES: [string, string][] = [
  ['wrist', 'thumb-metacarpal'],
  ['thumb-metacarpal', 'thumb-phalanx-proximal'],
  ['thumb-phalanx-proximal', 'thumb-phalanx-distal'],
  ['thumb-phalanx-distal', 'thumb-tip'],
  ...FINGERS.flatMap((f): [string, string][] => [
    ['wrist', `${f}-metacarpal`],
    [`${f}-metacarpal`, `${f}-phalanx-proximal`],
    [`${f}-phalanx-proximal`, `${f}-phalanx-intermediate`],
    [`${f}-phalanx-intermediate`, `${f}-phalanx-distal`],
    [`${f}-phalanx-distal`, `${f}-tip`],
  ]),
];
const JOINTS = [...new Set(BONES.flat())];
const UP = new THREE.Vector3(0, 1, 0);

export class HandView {
  private group = new THREE.Group();
  private knuckles: THREE.InstancedMesh;
  private bones: THREE.InstancedMesh;
  private mat: THREE.ShaderMaterial;
  private glow = 0;
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private dummy = new THREE.Object3D();

  constructor(parent: THREE.Object3D, color: THREE.Color) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: color.clone() }, uGlow: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vec4 p = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          vN = normalMatrix * mat3(instanceMatrix) * normal;
          vV = -p.xyz;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uGlow;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.6);
          vec3 col = uColor * (0.16 + 0.95 * rim) + mix(uColor, vec3(1.0), 0.5) * uGlow * 0.7;
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.knuckles = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), this.mat, JOINTS.length);
    this.bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 10, 1, true), this.mat, BONES.length);
    for (const m of [this.knuckles, this.bones]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    this.group.visible = false;
    parent.add(this.group);
  }

  setColor(color: THREE.Color) {
    (this.mat.uniforms.uColor.value as THREE.Color).copy(color);
  }

  /** Light the hand up for a hit; `strength` 0..1. */
  flash(strength: number) {
    this.glow = Math.max(this.glow, strength);
  }

  /** Follow the tracked joints, or hide when there are none. */
  update(joints: HandJoints | null, dt: number) {
    this.group.visible = !!joints;
    this.glow = Math.max(0, this.glow - dt * 5);
    this.mat.uniforms.uGlow.value = this.glow;
    if (!joints) return;
    const d = this.dummy;
    JOINTS.forEach((name, i) => {
      const j = joints[name];
      if (j?.visible) {
        d.position.copy(j.position);
        d.quaternion.identity();
        d.scale.setScalar((j.jointRadius ?? 0.008) * 0.92);
      } else d.scale.setScalar(0);
      d.updateMatrix();
      this.knuckles.setMatrixAt(i, d.matrix);
    });
    BONES.forEach(([from, to], i) => {
      const ja = joints[from], jb = joints[to];
      if (ja?.visible && jb?.visible) {
        this.a.copy(ja.position);
        this.b.copy(jb.position);
        d.position.copy(this.a).add(this.b).multiplyScalar(0.5);
        const len = this.b.sub(this.a).length() || 1e-4;
        d.quaternion.setFromUnitVectors(UP, this.b.divideScalar(len));
        const r = Math.min(ja.jointRadius ?? 0.008, jb.jointRadius ?? 0.008) * 0.78;
        d.scale.set(r, len, r);
      } else d.scale.setScalar(0);
      d.updateMatrix();
      this.bones.setMatrixAt(i, d.matrix);
    });
    this.knuckles.instanceMatrix.needsUpdate = true;
    this.bones.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    for (const m of [this.knuckles, this.bones]) { m.geometry.dispose(); m.dispose(); }
    this.mat.dispose();
  }
}
