// @ts-nocheck
// The back room: a horseshoe desk with everything in arm's reach, and a poster wall that takes its colours from the card you hold.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { tex } from './cards';

export const TOP = 0.9; // desk height, metres
const lerp = THREE.MathUtils.lerp;
export const canvasTex = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
const std = (color, roughness = 0.6, metalness = 0, more = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more });
/** Spot on a ring round the player. 0 is straight ahead, positive is right. */
export const ring = (deg, r, y = TOP) => { const a = THREE.MathUtils.degToRad(deg); return new THREE.Vector3(Math.sin(a) * r, y, -Math.cos(a) * r); };

const wood = () => canvasTex(1024, 1024, (g, w, h) => {
  g.fillStyle = '#3a1c12'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { const y = Math.random() * h, a = 0.03 + Math.random() * 0.09; g.strokeStyle = Math.random() < 0.6 ? `rgba(18,6,8,${a})` : `rgba(190,96,48,${a * 0.7})`; g.lineWidth = 0.6 + Math.random() * 2.4; g.beginPath(); for (let x = 0; x <= w; x += 32) { const yy = y + Math.sin(x * 0.006 + i * 0.05) * 14 + Math.sin(x * 0.017 + i) * 3; x ? g.lineTo(x, yy) : g.moveTo(x, yy); } g.stroke(); }
});
function blob(w, d, a = 0.75) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blob.t ??= canvasTex(128, 128, (g) => { const k = g.createRadialGradient(64, 64, 8, 64, 64, 64); k.addColorStop(0, 'rgba(0,0,0,1)'); k.addColorStop(0.55, 'rgba(0,0,0,.55)'); k.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = k; g.fillRect(0, 0, 128, 128); }), transparent: true, opacity: a, depthWrite: false })); m.renderOrder = 1; return m; }
export { blob, std };

// ---- The poster wall: concentric hand-drawn waves, blacklight paint, breathing slowly.
const WALL_VS = `varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const WALL_FS = `varying vec3 vP;uniform vec3 a,b,c,ink;uniform float t,flare,dim;
void main(){float ang=atan(vP.x,-vP.z);vec2 p=vec2(ang*2.6,vP.y-2.02);p.x*=.92;float r=length(p),th=atan(p.y,p.x);
 float k=min(1.,r/1.1);float w=r+k*(.075*sin(9.*th+r*2.6+t*.25)+.05*sin(5.*th-r*3.3-t*.18)+.03*sin(17.*th+r*6.+t*.3));
 float f=w/.17-t*.05,i=floor(f),q=fract(f),aa=fwidth(f)*1.2+.012;
 float m=mod(i,6.);vec3 col=m<1.?a:m<2.?ink*2.2:m<3.?b:m<4.?a*.62:m<5.?ink*1.6:c;
 float e=min(q,1.-q);col=mix(ink*.45,col,smoothstep(.07,.07+aa,e));
 float hair=sin(q*34.+sin(th*14.+i)*2.);col*=1.-.22*smoothstep(.55,1.,hair);
 float g=exp(-r*.42)*1.05+.13+flare*(.8*exp(-pow(r-fract(t*.6)*5.,2.)*1.6)+.35);
 col*=g*dim*mix(.18,1.,smoothstep(.55,1.5,vP.y))*mix(1.,.25,smoothstep(2.9,3.8,vP.y));
 gl_FragColor=vec4(col,1.);
 #include <colorspace_fragment>
}`;

export function makeRoom(scene, posters = []) {
  const o = { tick: [] };
  scene.background = new THREE.Color('#0a0413');
  scene.add(new THREE.HemisphereLight('#a98cff', '#2a0f24', 1.5));
  const lamp = new THREE.SpotLight('#ffe2bd', 16, 4, 0.75, 0.65, 1.6); lamp.position.set(-0.25, 2.35, -0.15); lamp.target.position.set(0, TOP, -0.6); lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.radius = 5; lamp.shadow.bias = -0.0004; lamp.shadow.camera.near = 0.5; scene.add(lamp, lamp.target);
  const warm = new THREE.PointLight('#ff7a2a', 1.5, 3.4); warm.position.set(-1.5, 1.75, 0.5);
  const cool = new THREE.PointLight('#3b7bff', 1.9, 3.4); cool.position.set(1.5, 1.75, 0.5); scene.add(warm, cool);
  o.lamp = lamp; o.warm = warm; o.cool = cool;

  // Wall, wainscot, floor, ceiling
  const U = o.wall = { a: { value: new THREE.Color('#ff2a86') }, b: { value: new THREE.Color('#ff7a00') }, c: { value: new THREE.Color('#1673ff') }, ink: { value: new THREE.Color('#1a0630') }, t: { value: 0 }, flare: { value: 0 }, dim: { value: 1 } };
  scene.add(new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 3.8, 96, 1, true).translate(0, 1.9, 0), new THREE.ShaderMaterial({ vertexShader: WALL_VS, fragmentShader: WALL_FS, uniforms: U, side: THREE.BackSide })));
  const woodT = wood(), woodW = woodT.clone(); woodW.wrapS = woodW.wrapT = THREE.RepeatWrapping; woodW.repeat.set(9, 1); woodW.rotation = Math.PI / 2;
  const rail = new THREE.Mesh(new THREE.CylinderGeometry(2.56, 2.56, 0.78, 96, 1, true).translate(0, 0.39, 0), std('#d08a7c', 0.6, 0, { map: woodW, side: THREE.BackSide })); scene.add(rail);
  const cap = new THREE.Mesh(new THREE.TorusGeometry(2.55, 0.022, 10, 120).rotateX(Math.PI / 2).translate(0, 0.79, 0), std('#c98a2c', 0.35, 0.9)); scene.add(cap);
  const rug = canvasTex(1024, 1024, (g, w) => { g.fillStyle = '#12061f'; g.fillRect(0, 0, w, w); const col = ['#5a1870', '#12061f', '#a0304f', '#12061f', '#c25a1c', '#12061f', '#1d3f9c', '#12061f']; for (let r = 500, i = 0; r > 0; r -= 26, i++) { g.beginPath(); for (let k = 0; k <= 200; k++) { const t = k / 200 * 6.2832, q = r + Math.min(1, r / 200) * (12 * Math.sin(9 * t + i * 0.45) + 7 * Math.sin(5 * t - i * 0.7)); g.lineTo(512 + q * Math.cos(t), 512 + q * Math.sin(t)); } g.fillStyle = col[i % 8]; g.fill(); } });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(2.6, 64).rotateX(-Math.PI / 2), std('#ffffff', 0.95, 0, { map: rug })); floor.receiveShadow = true; scene.add(floor);
  scene.add(new THREE.Mesh(new THREE.CircleGeometry(2.6, 48).rotateX(Math.PI / 2).translate(0, 3.8, 0), new THREE.MeshBasicMaterial({ color: '#07030d' })));

  // The desk: a horseshoe, walnut top, brass edge, felt where the cards go
  const arc = (r0, r1, half) => { const s = new THREE.Shape(), a = Math.PI / 2; s.absarc(0, 0, r1, a - half, a + half, false); s.absarc(0, 0, r0, a + half, a - half, true); return s; };
  const slab = (r0, r1, half, d, bevel, mat) => { const g = new THREE.ExtrudeGeometry(arc(r0, r1, half), { depth: d, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 72 }); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; return m; };
  const woodD = woodT.clone(); woodD.wrapS = woodD.wrapT = THREE.RepeatWrapping; woodD.repeat.set(1.1, 1.1);
  const walnut = std('#c9a09a', 0.42, 0.05, { map: woodD }), H = 1.95;
  const top = slab(0.33, 0.98, H, 0.03, 0.006, walnut); top.position.y = TOP - 0.036; scene.add(top);
  const apron = slab(0.4, 0.95, H - 0.03, 0.09, 0, std('#1c0b18', 0.8)); apron.position.y = TOP - 0.13; scene.add(apron);
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.93, 0.93, TOP - 0.1, 64, 1, true, Math.PI - H + 0.05, 2 * H - 0.1), std('#5b3a40', 0.7, 0, { map: woodW, side: THREE.DoubleSide })); leg.position.y = (TOP - 0.1) / 2; scene.add(leg);
  o.glow = new THREE.MeshBasicMaterial({ color: '#ff7a00' });
  const led = new THREE.Mesh(new THREE.TorusGeometry(0.336, 0.0022, 6, 90, 2 * H), o.glow); led.rotation.set(Math.PI / 2, 0, Math.PI / 2 - H); led.scale.y = 1; led.rotation.x = -Math.PI / 2; led.position.y = TOP - 0.02; scene.add(led);
  const feltT = canvasTex(1024, 512, (g, w, h) => { g.fillStyle = '#35105e'; g.fillRect(0, 0, w, h); for (let i = 0; i < 24000; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,.035)' : 'rgba(0,0,0,.06)'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); } });
  const mat = new THREE.Mesh(new RoundedBoxGeometry(0.45, 0.006, 0.205, 4, 0.003), std('#ffffff', 0.95, 0, { map: feltT })); mat.position.set(0, TOP + 0.002, -0.5); mat.receiveShadow = true; scene.add(mat);
  const five = canvasTex(1024, 466, (g, w, h) => { g.strokeStyle = 'rgba(255,214,120,.55)'; g.lineWidth = 3; g.strokeRect(18, 18, w - 36, h - 36); g.strokeStyle = 'rgba(255,214,120,.28)'; g.setLineDash([9, 8]); for (let i = 0; i < 5; i++) { const x = w / 2 + (i - 2) * 0.079 / 0.45 * w; g.beginPath(); g.roundRect(x - 74, h / 2 - 103, 148, 206, 9); g.stroke(); } });
  const lines = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.205).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: five, transparent: true, depthWrite: false })); lines.position.set(0, TOP + 0.0056, -0.5); scene.add(lines);
  /** Where each of a pack's five cards lands. */
  o.spot = (i) => ({ p: new THREE.Vector3((i - 2) * 0.079, TOP + 0.0068, -0.5), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)) });

  // Framed posters: this week's covers, off to each side
  const frame = (src, deg, y, s) => { const g = new THREE.Group(), p = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshBasicMaterial({ map: tex(src), color: '#c9c9c9' })); const f = new THREE.Mesh(new RoundedBoxGeometry(s + 0.07, s + 0.07, 0.03, 2, 0.008), std('#0d0713', 0.35, 0.3)); f.position.z = -0.018; g.add(f, p); g.position.copy(ring(deg, 2.42, y)); g.lookAt(0, y, 0); scene.add(g); };
  [-101, -78, 78, 101].forEach((deg, i) => posters[i] && frame(posters[i], deg, 1.85, 0.82));

  o.palette = null;
  /** Repaint the room in a card's colours. */
  o.wear = (look) => { o.palette = look; };
  const home = { lanes: ['#ff2a86', '#ff7a00', '#1673ff'], accent: '#ff7a00', background: '#1a0630' }, tmp = new THREE.Color();
  o.update = (dt, t) => { const L = o.palette ?? home, k = 1 - Math.exp(-dt * 2.6); U.a.value.lerp(tmp.set(L.lanes[0]), k); U.b.value.lerp(tmp.set(L.lanes[1]), k); U.c.value.lerp(tmp.set(L.lanes[2]), k); U.ink.value.lerp(tmp.set(o.palette ? L.background : home.background).lerp(new THREE.Color('#1a0630'), 0.4), k); o.glow.color.lerp(tmp.set(L.accent), k); warm.color.lerp(tmp.set(L.lanes[0]), k); cool.color.lerp(tmp.set(L.lanes[2]), k); U.t.value = t; U.flare.value *= Math.exp(-dt * 1.1); };
  return o;
}

// ---- The hobby box: the real art on every face, 24 packs standing inside, one Box Topper on top.
export function makeBox(open = true) {
  const W = 0.16, H = 0.108, D = 0.118, o = new THREE.Group(), ink = std('#14041f', 0.7), white = std('#e9dfd0', 0.8);
  const face = (src, w, h) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), std('#ffffff', 0.38, 0, { map: tex(src) }));
  const wall = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), white); m.position.set(x, y, z); m.castShadow = true; o.add(m); };
  const th = 0.002; wall(W, H, th, 0, H / 2, D / 2 - th / 2); wall(W, H, th, 0, H / 2, -D / 2 + th / 2); wall(th, H, D, -W / 2 + th / 2, H / 2, 0); wall(th, H, D, W / 2 - th / 2, H / 2, 0); wall(W, th, D, 0, th / 2, 0);
  const f = face('/data/room/box-front.jpg', W, H); f.position.set(0, H / 2, D / 2 + 0.0003); const l = face('/data/room/box-side.jpg', D, H); l.rotation.y = -Math.PI / 2; l.position.set(-W / 2 - 0.0003, H / 2, 0); const r = face('/data/room/box-side.jpg', D, H); r.rotation.y = Math.PI / 2; r.position.set(W / 2 + 0.0003, H / 2, 0); o.add(f, l, r);
  const lid = new THREE.Group(); lid.position.set(0, H, -D / 2); const plate = new THREE.Mesh(new THREE.BoxGeometry(W, th, D), white); plate.position.set(0, th / 2, D / 2); plate.castShadow = true; const t = face('/data/room/box-top.jpg', W, D); t.rotation.x = -Math.PI / 2; t.position.set(0, th + 0.0003, D / 2); const under = face('/data/room/box-top.jpg', W, D); under.rotation.set(Math.PI / 2, 0, 0); under.position.set(0, -0.0003, D / 2); lid.add(plate, t, under); o.add(lid);
  o.lid = lid; o.packs = []; o.hit = new THREE.Mesh(new THREE.BoxGeometry(W, H, D).translate(0, H / 2, 0), new THREE.MeshBasicMaterial({ visible: false })); o.add(o.hit);
  if (open) { const geo = new THREE.BoxGeometry(0.069, 0.096, 0.0062), fr = std('#ffffff', 0.32, 0, { map: tex('/data/gen1/wax-pack.jpg') }), e = std('#e0641c', 0.4), e2 = std('#2456d8', 0.4);
    for (let row = 0; row < 12; row++) for (let c = 0; c < 2; c++) { const m = new THREE.Mesh(geo, [e2, e, e, e2, fr, fr]); m.position.set((c - 0.5) * 0.0745, 0.053, D / 2 - 0.0125 - row * 0.0086); m.rotation.x = -0.05; m.castShadow = true; m.userData.home = m.position.clone(); o.add(m); o.packs.push(m); } }
  return o;
}

// ---- The board: split flaps, so a score arrives with a clatter.
const FLAPS = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,%:·/-\'!';
export function makeBoard(onFlap) {
  const COLS = 24, ROWS = 5, cw = 64, ch = 100, c = document.createElement('canvas'); c.width = COLS * cw; c.height = ROWS * ch; const g = c.getContext('2d'), t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const cells = Array.from({ length: COLS * ROWS }, () => ({ now: ' ', want: ' ', left: 0, wait: 0, tone: 0 })); let ink = ['#fff3d6', '#ffb800'];
  const draw = (i) => { const x = i % COLS * cw, y = Math.floor(i / COLS) * ch, k = cells[i]; g.fillStyle = '#07030d'; g.fillRect(x, y, cw, ch); g.fillStyle = '#1b1024'; g.beginPath(); g.roundRect(x + 3, y + 4, cw - 6, ch - 8, 6); g.fill(); g.fillStyle = 'rgba(255,255,255,.045)'; g.fillRect(x + 3, y + 4, cw - 6, ch / 2 - 5);
    if (k.now !== ' ') { g.fillStyle = ink[k.tone]; g.font = '66px Anton'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(k.now, x + cw / 2, y + ch / 2 + 4, cw - 10); } g.fillStyle = '#07030d'; g.fillRect(x + 3, y + ch / 2 - 1, cw - 6, 2.5); };
  cells.forEach((_, i) => draw(i));
  const o = new THREE.Group(), w = 1.72, h = w * c.height / c.width, scr = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t }));
  const box = new THREE.Mesh(new RoundedBoxGeometry(w + 0.09, h + 0.09, 0.09, 4, 0.02), std('#120718', 0.4, 0.2)); box.position.z = -0.047; const trim = new THREE.Mesh(new RoundedBoxGeometry(w + 0.12, h + 0.12, 0.05, 4, 0.02), std('#c98a2c', 0.3, 0.95)); trim.position.z = -0.06; o.add(trim, box, scr);
  const rod = (x) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1.6), std('#c98a2c', 0.3, 0.95)); m.position.set(x, h / 2 + 0.8, -0.06); o.add(m); }; rod(-0.6); rod(0.6);
  /** Up to five lines. A line can be [left, right], and a line starting with * is lit in gold. */
  o.show = (lines) => { for (let r = 0; r < ROWS; r++) { let L = lines[r] ?? '', gold = 0; if (Array.isArray(L)) { const [a, b] = L; gold = b.startsWith('*') ? 2 : 0; const B = b.replace('*', ''); L = a.slice(0, COLS - B.length - 1).padEnd(COLS - B.length) + B; if (gold) gold = COLS - B.length; else gold = -1; } else if (L.startsWith('*')) { L = L.slice(1); gold = 0; } else gold = -1; L = L.toUpperCase().replace(/’/g, "'").padEnd(COLS).slice(0, COLS);
    for (let k = 0; k < COLS; k++) { const cell = cells[r * COLS + k], to = FLAPS.includes(L[k]) ? L[k] : ' ', tone = gold >= 0 && k >= gold ? 1 : 0; if (cell.want === to && cell.tone === tone) continue; cell.want = to; cell.tone = tone; cell.left = 3 + Math.floor(Math.random() * 7); cell.wait = k * 0.018 + r * 0.05; } } };
  let acc = 0; o.update = (dt) => { acc += dt; if (acc < 0.045) return; const step = acc; acc = 0; let n = 0; cells.forEach((k, i) => { if (!k.left) return; if ((k.wait -= step) > 0) { n += 0.01; return; } k.left--; k.now = k.left ? FLAPS[1 + Math.floor(Math.random() * 36)] : k.want; draw(i); n++; }); if (n) { t.needsUpdate = true; if (n >= 1) onFlap(); } };
  return o;
}

// ---- Records on the wall: one per song this week. Clear it for black, 80% for silver, 93% for gold.
export const METAL = { none: null, black: '#15101c', silver: '#c7ccd6', gold: '#e8ae2c' };
export function makeRecord(radius, art) {
  const o = new THREE.Group(), grooves = makeRecord.t ??= canvasTex(1024, 1024, (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, 1024, 1024); for (let r = 190; r < 506; r += 2.6) { g.strokeStyle = `rgba(0,0,0,${0.12 + 0.3 * Math.random() * (Math.floor(r / 56) % 2 ? 1 : 0.6)})`; g.lineWidth = 1.2; g.beginPath(); g.arc(512, 512, r, 0, 7); g.stroke(); } });
  const shine = makeRecord.s ??= canvasTex(512, 512, (g) => { const k = g.createConicGradient(0.6, 256, 256);[[0, 0], [0.06, 0.55], [0.12, 0], [0.38, 0], [0.44, 0.22], [0.5, 0], [0.56, 0.5], [0.62, 0], [0.88, 0], [0.94, 0.22], [1, 0]].forEach(([a, b]) => k.addColorStop(a, `rgba(255,255,255,${b})`)); g.fillStyle = k; g.beginPath(); g.arc(256, 256, 254, 0, 7); g.arc(256, 256, 95, 0, 7, true); g.fill('evenodd'); });
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, radius * 0.02, 72).rotateX(Math.PI / 2), [std('#15101c', 0.4, 0.2), std('#15101c', 0.33, 0.25, { map: grooves }), std('#15101c', 0.4)]);
  const sh = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.99, 64), new THREE.MeshBasicMaterial({ map: shine, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending })); sh.position.z = radius * 0.0115;
  const label = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.36, 48), new THREE.MeshBasicMaterial({ color: art ? '#ffffff' : '#2a1238', map: art ? tex(art) : null })); label.position.z = radius * 0.013;
  const hole = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.025, 16), new THREE.MeshBasicMaterial({ color: '#07030d' })); hole.position.z = radius * 0.014;
  const spin = new THREE.Group(); spin.add(disc, label, hole); o.add(spin, sh); o.spin = spin; o.label = label; o.disc = disc;
  o.metal = (m) => { const c = METAL[m] ?? METAL.black, met = m === 'gold' || m === 'silver'; disc.material.forEach((x) => { x.color.set(c); x.metalness = met ? 0.55 : 0.25; x.roughness = met ? 0.3 : 0.35; x.emissive.set(met ? c : '#000'); x.emissiveIntensity = met ? 0.28 : 0; }); };
  o.art = (map) => { label.material.map = map; label.material.color.set(map ? '#fff' : '#2a1238'); label.material.needsUpdate = true; };
  o.metal('black'); return o;
}

// ---- The spark jar
export function makeJar() {
  const o = new THREE.Group(), R = 0.034, H = 0.085, N = 160;
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.94, H, 40, 1, true).translate(0, H / 2, 0), new THREE.MeshStandardMaterial({ color: '#bfe6ff', roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.17, side: THREE.DoubleSide, depthWrite: false })); const lid = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.05, R * 1.05, 0.011, 40).translate(0, H + 0.004, 0), std('#c98a2c', 0.3, 0.95)); const base = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.95, R * 0.95, 0.004, 40).translate(0, 0.002, 0), std('#3a2a4a', 0.2)); glass.renderOrder = 5;
  const g = new THREE.BufferGeometry(), p = new Float32Array(N * 3), seed = Array.from({ length: N }, () => [Math.random() * 6.28, Math.sqrt(Math.random()) * R * 0.82, Math.random(), Math.random() * 6.28]); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const dot = canvasTex(64, 64, (c) => { const k = c.createRadialGradient(32, 32, 0, 32, 32, 32); k.addColorStop(0, '#fff'); k.addColorStop(0.25, '#ffd24a'); k.addColorStop(1, 'rgba(255,120,0,0)'); c.fillStyle = k; c.fillRect(0, 0, 64, 64); }); const pts = new THREE.Points(g, new THREE.PointsMaterial({ map: dot, size: 0.011, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); pts.frustumCulled = false; o.add(base, pts, glass, lid);
  const lc = document.createElement('canvas'); lc.width = 256; lc.height = 128; const lt = new THREE.CanvasTexture(lc); lt.colorSpace = THREE.SRGBColorSpace; const lab = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.01, R * 0.99, 0.026, 24, 1, true, Math.PI * 1.72, Math.PI * 0.56).translate(0, 0.03, 0), new THREE.MeshBasicMaterial({ map: lt })); o.add(lab);
  let fill = 0, want = 0; o.set = (n) => { want = n; const c = lc.getContext('2d'); c.fillStyle = '#fbf4e2'; c.fillRect(0, 0, 256, 128); c.fillStyle = '#14041f'; c.textAlign = 'center'; c.font = '66px Anton'; c.fillText(n.toLocaleString('en-US'), 128, 72); c.font = '700 26px "JetBrains Mono"'; c.fillText('SPARKS', 128, 108); lt.needsUpdate = true; };
  o.update = (dt, t) => { fill += (want - fill) * Math.min(1, dt * 1.6); const n = Math.min(N, Math.ceil(fill / 4)), h = Math.min(1, 0.22 + fill / 900) * (H - 0.012); for (let i = 0; i < N; i++) { const [a, r, y, f] = seed[i]; p[i * 3] = Math.cos(a + t * 0.2) * r; p[i * 3 + 1] = i < n ? 0.007 + y * h + Math.sin(t * 1.4 + f) * 0.003 : -9; p[i * 3 + 2] = Math.sin(a + t * 0.2) * r; } g.attributes.position.needsUpdate = true; };
  o.set(0); return o;
}
export { lerp };
