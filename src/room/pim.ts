// @ts-nocheck
// The PIM: a tabletop deck. Stand a card in the slot, it swallows it, and the record on top becomes the level.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { std, blob, makeRecord } from './room';
import { tex, CH } from './cards';

export function makePim() {
  const o = new THREE.Group(), body = new THREE.MeshStandardMaterial({ color: '#1d0c30', roughness: 0.34, metalness: 0.3 }), gold = std('#e0a02c', 0.28, 0.95), dark = std('#08040e', 0.6);
  const add = (geo, mat, x, y, z, to = o) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; to.add(m); return m; };
  const sh = blob(0.54, 0.42); sh.position.y = 0.0015; o.add(sh);
  add(new RoundedBoxGeometry(0.36, 0.058, 0.25, 5, 0.012), body, 0, 0.034, 0);
  add(new RoundedBoxGeometry(0.366, 0.006, 0.256, 3, 0.003), gold, 0, 0.064, 0); add(new RoundedBoxGeometry(0.354, 0.007, 0.244, 3, 0.003), body, 0, 0.0655, 0);
  // Cheeks: light on the left, dark on the right, the same split as the card back
  const s = new THREE.Shape(); s.moveTo(-0.13, 0); s.lineTo(0.13, 0); s.lineTo(0.13, 0.052); s.quadraticCurveTo(0.12, 0.07, 0.1, 0.072); s.lineTo(-0.07, 0.086); s.quadraticCurveTo(-0.082, 0.15, -0.1, 0.152); s.lineTo(-0.13, 0.152); s.closePath();
  const cheek = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: true, bevelSize: 0.0025, bevelThickness: 0.0025, bevelSegments: 3, curveSegments: 12 }).rotateY(-Math.PI / 2);
  add(cheek, std('#ff6a00', 0.32, 0.1), -0.181, 0.004, 0); add(cheek, std('#1673ff', 0.32, 0.1), 0.193, 0.004, 0);
  // Back panel: the logo and the read-out
  const riser = new THREE.Group(); riser.position.set(0, 0.066, -0.108); riser.rotation.x = -0.16; o.add(riser);
  add(new RoundedBoxGeometry(0.356, 0.086, 0.026, 4, 0.006), body, 0, 0.041, 0, riser);
  const logo = new THREE.Mesh(new THREE.PlaneGeometry(0.114, 0.0752), new THREE.MeshBasicMaterial({ map: tex('/data/record/pim-plate.webp'), transparent: true })); logo.position.set(-0.113, 0.042, 0.0136); riser.add(logo);
  const c = document.createElement('canvas'); c.width = 1024; c.height = 288; const g = c.getContext('2d'), t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  add(new RoundedBoxGeometry(0.221, 0.068, 0.006, 3, 0.003), gold, 0.058, 0.041, 0.0112, riser); const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.213, 0.06), new THREE.MeshBasicMaterial({ map: t })); scr.position.set(0.058, 0.041, 0.0145); riser.add(scr);
  o.say = (big, small = '', bar = 0, tint = '#ffb800') => { g.fillStyle = '#0c0312'; g.fillRect(0, 0, 1024, 288); g.fillStyle = tint; g.textBaseline = 'middle'; let z = 124; do { g.font = `${z}px Anton`; z -= 4; } while (g.measureText(big).width > 690 && z > 40); g.fillText(big, 32, 104); g.globalAlpha = 0.85; g.font = '700 40px "JetBrains Mono"'; g.fillText(small, 34, 206, 690); g.globalAlpha = 1; if (bar) { g.fillStyle = tint + '44'; g.fillRect(34, 250, 690, 14); g.fillStyle = tint; g.fillRect(34, 250, 690 * Math.min(1, bar), 14); } t.needsUpdate = true; };
  // Platter
  const px = -0.078, pz = -0.008; add(new THREE.CylinderGeometry(0.089, 0.092, 0.006, 64), gold, px, 0.071, pz); const rec = o.record = makeRecord(0.085); rec.rotation.x = -Math.PI / 2; rec.position.set(px, 0.0765, pz); o.add(rec); o.recordHome = rec.position.clone();
  const arm = o.arm = new THREE.Group(); arm.position.set(0.028, 0.069, -0.078); o.add(arm); add(new THREE.CylinderGeometry(0.0125, 0.014, 0.02, 24), gold, 0, 0.01, 0, arm); add(new THREE.CylinderGeometry(0.0022, 0.0022, 0.104, 10).rotateX(Math.PI / 2), std('#e8e8f0', 0.2, 0.9), 0, 0.0205, 0.052, arm); add(new RoundedBoxGeometry(0.01, 0.006, 0.02, 2, 0.002), dark, 0, 0.0175, 0.108, arm); o.armTo = (k) => { arm.rotation.y = THREE.MathUtils.lerp(0.02, -0.62, k); arm.rotation.x = -0.09 * Math.sin(Math.PI * Math.min(1, k)); }; o.armTo(0);
  // The slot
  const sx = 0.112, sz = -0.035; add(new RoundedBoxGeometry(0.092, 0.03, 0.036, 4, 0.006), body, sx, 0.079, sz); add(new RoundedBoxGeometry(0.076, 0.002, 0.012, 2, 0.0009), gold, sx, 0.0942, sz); add(new THREE.BoxGeometry(0.069, 0.0022, 0.005), new THREE.MeshBasicMaterial({ color: '#000' }), sx, 0.0946, sz);
  o.light = new THREE.MeshBasicMaterial({ color: '#ffb800' }); const rim = new THREE.Mesh(new RoundedBoxGeometry(0.0945, 0.0024, 0.0385, 3, 0.001), o.light); rim.position.set(sx, 0.0685, sz); o.add(rim);
  o.slot = new THREE.Object3D(); o.slot.position.set(sx, 0.095 + CH / 2 + 0.018, sz); o.add(o.slot); o.seat = new THREE.Object3D(); o.seat.position.set(sx, 0.095 + CH * 0.5 - 0.034, sz); o.add(o.seat);
  // Three keys: left, middle, right, the way every level is played
  o.keys = [0, 1, 2].map((i) => { const k = new THREE.Group(); k.position.set((i - 1) * 0.113, 0.0665, 0.084); const m = add(new RoundedBoxGeometry(0.106, 0.014, 0.062, 4, 0.004), std('#b9aea2', 0.2, 0), 0, 0.006, 0, k); const lamp = new THREE.Mesh(new RoundedBoxGeometry(0.084, 0.0018, 0.007, 2, 0.0008), new THREE.MeshBasicMaterial({ color: '#4a2a5a' })); lamp.position.set(0, 0.0135, 0.018); k.add(lamp); k.lamp = lamp.material; k.on = 0; k.hit = m; o.add(k); return k; });
  o.press = (i, color) => { o.keys[i].on = 1; if (color) o.keys[i].tint = new THREE.Color(color); };
  o.hit = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.17, 0.27).translate(0, 0.085, 0), new THREE.MeshBasicMaterial({ visible: false })); o.add(o.hit);
  o.spinning = 0; const off = new THREE.Color('#4a2a5a'), lc = new THREE.Color();
  o.update = (dt, time, lit) => { rec.spin.rotation.z -= dt * o.spinning * 3.5; o.light.color.set(lit ?? '#ffb800').multiplyScalar(0.62 + 0.38 * Math.sin(time * 3)); for (const k of o.keys) { k.on = Math.max(k.hold ? 0.8 : 0, k.on - dt * 2.2); k.children[0].position.y = 0.006 - 0.004 * Math.min(1, k.on * 1.5); k.lamp.color.copy(lc.copy(off).lerp(k.tint ?? lc, Math.min(1, k.on * 1.5))); } };
  o.scale.setScalar(1.08); o.say('INSERT CARD', 'Any card is a level'); return o;
}
