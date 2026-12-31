// @ts-nocheck
/**
 * createRoom.ts: PIM in first person. A desk with your packs, your binder and the PIM itself, a wall that takes its
 * colours from the card you hold, and the scores on a board across the room. The same room runs on a screen, on a
 * phone and in a headset. RoomPage.tsx is the only thing that should use it.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { readCover } from '../xr/vrColors';
import { HandView } from '../xr/vrHands';
import { FOIL_PRIZES } from '../lib/waxFoils';
import { makeCard, TIERS, LISTEN, tex } from './cards';
import { makePack, makeFoil, T } from './wax';
import { makeRoom, makeBox, makeBoard, makeRecord, makeJar, blob, ring, TOP, std, canvasTex } from './room';
import { makePim } from './pim';
import { makeBinder } from './binder';
import { Level } from './level';
import { boardIdle, loadBests, metalOf, prizeSparks, saveRun, shortTitle } from './roomData';
import * as S from './sound';

const V = (x, y, z) => new THREE.Vector3(x, y, z), ease = (x) => x * x * (3 - 2 * x), out = (x) => 1 - (1 - x) ** 3, pop = (x) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
const FLIP = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI), LAMP = 16, tierOf = (c) => TIERS.indexOf(c.rarity), num = (n) => n.toLocaleString('en-US');

/**
 * @param canvas  what to draw on
 * @param data    { cards, sections, wall, sparks, loan, packs, isBox, topper }, all from roomData.ts
 * @param on      { ui(state), foils(): Promise<prizes by copy id>,
 *                opened(packs left, topper still inside, cards just opened), shop(), mainGame(songId, sleeve) }
 */
export function createRoom(canvas, data, on) {
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches; let dead = false; const undo = [];
  const listen = (t, type, fn, o) => { t.addEventListener(type, fn, o); undo.push(() => t.removeEventListener(type, fn, o)); };

  // ---- What the player has
  let owned = new Map(), cards = [], bests = loadBests(); const loose = new Set(); // loose: out on the desk, not in the binder yet
  const take = (list) => { cards = list; owned = new Map(); for (const c of list) { if (!owned.has(c.key)) owned.set(c.key, []); owned.get(c.key).push(c); } owned.forEach((l) => l.sort((a, b) => tierOf(b) - tierOf(a) || a.no - b.no)); }; take(data.cards);
  const inBook = (key) => (owned.get(key) ?? []).filter((c) => !loose.has(c.id)), best = (songId) => bests[xr?.on ? 'hands' : 'keys'][songId] ?? bests.hands[songId] ?? bests.keys[songId];
  const packs = [...(data.packs ?? [])]; packs.flat().forEach((c) => loose.add(c.id)); let boxed = !!data.isBox && packs.length > 0, topperCard = data.topper ?? null, foils = null; if (topperCard) loose.add(topperCard.id);

  // ---- Renderer
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true; renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local-floor'); renderer.xr.setFoveation(1);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(46, 1, 0.02, 60);
  { const p = new THREE.PMREMGenerator(renderer), e = new RoomEnvironment(); scene.environment = p.fromScene(e, 0.04).texture; scene.environmentIntensity = 0.38; e.dispose(); p.dispose(); }
  const room = makeRoom(scene, data.wall.slice(1, 5).map((w) => w.art).filter(Boolean));
  const put = (o, deg, r, y = TOP, turn = 0) => { o.position.copy(ring(deg, r, y)); o.rotation.y = -THREE.MathUtils.degToRad(deg + turn); scene.add(o); return o; };
  const box = put(makeBox(), 0, 0.8), spareBox = put(makeBox(false), -21, 0.86, TOP, 6), jar = put(makeJar(), 22, 0.8);
  [[box, 0.24], [spareBox, 0.24], [jar, 0.11]].forEach(([o, s]) => { const b = blob(s, s * 0.85, 0.8); b.position.y = 0.0012; o.add(b); }); let sparks = data.sparks, prizes = {}; jar.set(sparks);
  /** Foil sparks the server has already paid, for sticks that are still wrapped. They're poured in one at a time. */
  const unpoured = () => [...packs.flat().map((c) => prizes[c.id]), ...(inside?.foils ?? []), foil?.prize].reduce((n, p) => n + (p ? prizeSparks(p) : 0), 0);
  const pim = put(makePim(), 53, 0.67), binder = put(makeBinder({ sections: data.sections, all: () => cards.filter((c) => !loose.has(c.id)), owned: inBook, best, gold: () => new Set([...Object.entries(bests.hands), ...Object.entries(bests.keys)].filter(([, b]) => b.acc >= 93).map(([k]) => k)).size }), -56, 0.68);
  const easel = new THREE.Group(); { const m = std('#c98a2c', 0.3, 0.95), a = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.004, 0.02), m), b = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.06, 0.003), m); a.position.set(0, 0.004, 0.006); b.position.set(0, 0.03, -0.012); b.rotation.x = -0.24; easel.add(a, b); } put(easel, 11.5, 0.83); easel.visible = false;
  const board = makeBoard(S.flap); board.position.copy(ring(0, 2.3, 2.12)); board.rotation.x = 0.06; scene.add(board);

  // Records on the wall: this week's songs, once you've played them
  const pegs = {}; data.wall.forEach((w, i) => { const side = i % 2 ? 1 : -1, col = Math.floor(i / 2) % 2, row = i > 3 ? 1 : 0, deg = side * (34 + col * 12.5), y = 2.36 - row * 0.58, g = new THREE.Group(); g.position.copy(ring(deg, 2.42, y)); g.lookAt(0, y, 0); scene.add(g);
    const hole = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.0035, 8, 64), std('#c98a2c', 0.35, 0.9)), bg = new THREE.Mesh(new THREE.CircleGeometry(0.17, 48), new THREE.MeshBasicMaterial({ color: '#0d0518', transparent: true, opacity: 0.72 })); bg.position.z = -0.004;
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.06), new THREE.MeshBasicMaterial({ map: canvasTex(768, 128, (c) => { c.fillStyle = '#fbf4e2'; c.beginPath(); c.roundRect(0, 0, 768, 128, 10); c.fill(); c.fillStyle = '#14041f'; c.textAlign = 'center'; c.textBaseline = 'middle'; let z = 74; do c.font = `${z--}px Anton`; while (c.measureText(w.title).width > 720 && z > 20); c.fillText(w.title, 384, 70); }) })); lab.position.set(0, -0.225, 0); g.add(bg, hole, lab);
    const rec = makeRecord(0.163, w.art); rec.position.z = 0.012; rec.visible = false; g.add(rec); pegs[w.songId] = { g, rec }; });
  const hang = () => { for (const k in pegs) { const b = best(k); pegs[k].rec.visible = !!b; if (b) pegs[k].rec.metal(metalOf(b.acc)); } };

  // ---- Sparkle: foil flakes, and rays behind a big pull
  const FL = 220, flakes = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.0055, 0.0035), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), FL), bits = Array.from({ length: FL }, () => ({ life: 0, p: V(0, -9, 0), v: V(0, 0, 0), r: V(0, 0, 0) })), dm = new THREE.Object3D(); flakes.frustumCulled = false; scene.add(flakes);
  for (let i = 0; i < FL; i++) flakes.setColorAt(i, new THREE.Color('#fff'));
  function burst(at, colors, n, speed = 0.55) { let k = 0; bits.forEach((b, i) => { if (k >= n || b.life > 0) return; k++; const a = Math.random() * 6.283, z = Math.random() * 2 - 1, s = Math.sqrt(1 - z * z), v = speed * (0.35 + Math.random()); b.p.copy(at); b.v.set(Math.cos(a) * s * v, z * v + 0.35, Math.sin(a) * s * v * 0.6 + 0.08); b.r.set(Math.random() * 6, Math.random() * 6, 9 + Math.random() * 14); b.life = 1.6 + Math.random(); flakes.setColorAt(i, new THREE.Color(colors[i % colors.length])); }); flakes.instanceColor.needsUpdate = true; }
  const rays = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, map: canvasTex(512, 512, (g) => { g.translate(256, 256); for (let i = 0; i < 22; i++) { g.rotate(6.2832 / 22); const k = g.createLinearGradient(0, 0, 256, 0); k.addColorStop(0, 'rgba(255,255,255,.95)'); k.addColorStop(0.5, 'rgba(255,255,255,.3)'); k.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = k; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(130, 6, 256, -8); g.lineTo(250, 34); g.quadraticCurveTo(120, 26, 0, 0); g.fill(); } }) })); scene.add(rays); let rayTo = 0;
  const makeVeil = () => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 12), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false, toneMapped: false })); m.renderOrder = 9999; m.frustumCulled = false; return m; }, veil = makeVeil(); scene.add(veil); let levelVeil = null; const fade = { v: 1, color: '#07030d' };

  // ---- Moving things
  const tweens = new Set(), tween = (dur, fn) => new Promise((ok) => tweens.add({ t: 0, dur: calm ? Math.min(dur, 0.25) : dur, fn, ok })), wait = (s) => new Promise((ok) => tweens.add({ t: 0, dur: s, fn: () => {}, ok }));
  const fly = (o, p, q, dur = 0.45, lift = 0.03, e = ease) => { const p0 = o.position.clone(), q0 = o.quaternion.clone(), P = p.clone(), Q = q.clone(); return tween(dur, (k) => { const x = e(k); o.position.lerpVectors(p0, P, x); o.position.y += Math.sin(Math.PI * k) * lift; o.quaternion.slerpQuaternions(q0, Q, Math.min(1, Math.max(0, x))); }); };
  const world = (o) => ({ p: o.getWorldPosition(V(0, 0, 0)), q: o.getWorldQuaternion(new THREE.Quaternion()) });

  // ---- Where you're looking. On a screen the head leans in to each spot; in a headset it's just your head.
  const spots = { room: { t: V(0, 1.38, -1), d: V(0, 0.17, 1), w: 3.5, h: 2.25, far: 3.3 }, packs: { t: V(0, TOP + 0.055, -0.63), d: V(0, 0.62, 1), w: 0.62, h: 0.47 }, binder: { t: ring(-56, 0.685, TOP + 0.075), d: ring(-56, -1, 0).add(V(0, 1.25, 0)), w: 0.56, h: 0.47, drop: 0.035 }, pim: { t: ring(53, 0.66, TOP + 0.085), d: ring(53, -1, 0).add(V(0, 0.75, 0)), w: 0.56, h: 0.4 }, scores: { t: V(0, 2.02, -2.2), d: V(0, -0.2, 1), w: 4.3, h: 1.5, far: 4.2 }, show: { t: V(0, 1.62, -2.4), d: V(0, 0, 1), w: 2.3, h: 2.45, far: 4.2 } };
  let spot = 'room', yaw = 0, pitch = 0; const eye = { p: V(0, 1.5, 0.3), q: new THREE.Quaternion() }, goal = { p: V(0, 1.5, 0.3), q: new THREE.Quaternion() };
  function aim() { const s = spots[spot], f = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), dist = Math.max(s.h / 2 / f, s.w / 2 / (f * camera.aspect)); goal.p.copy(s.t).addScaledVector(s.d.clone().normalize(), Math.min(dist, s.far ?? 1.4)); const t = s.t.clone(); t.y -= s.h * (s.drop ?? (spot === 'room' ? 0.02 : 0.12)); goal.q.setFromRotationMatrix(new THREE.Matrix4().lookAt(goal.p, t, V(0, 1, 0))); }
  /** A phone held upright looks at one page of the binder at a time; anything wider sees both. */
  let half = 1; const tall = () => !xr.on && camera.aspect < 0.8;
  function facePage(h) { half = h; const s = spots.binder; s.t = ring(-56, 0.685, TOP + 0.075).add(V(tall() ? (h ? 0.118 : -0.108) : 0, 0, 0).applyQuaternion(binder.quaternion)); s.w = tall() ? 0.262 : 0.56; if (spot === 'binder') aim(); }
  const go = (s) => { spot = s; yaw = pitch = 0; aim(); };

  // ---- Your hand
  const xr = { on: false, hold: null, pull: null, pads: [0, 1].map((i) => ({ i, c: renderer.xr.getController(i), g: renderer.xr.getControllerGrip(i), h: renderer.xr.getHand(i), pinch: false, src: null })) };
  const buzz = (v, ms) => { for (const p of xr.pads) try { p.src?.gamepad?.hapticActuators?.[0]?.pulse?.(v, ms); } catch { /* none */ } };
  let held = null; const spin = { x: 0, y: 0, vx: 0 }, tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler();
  function handPose(near = 0.25) {
    const h = xr.on && xr.hold !== null ? xr.pads[xr.hold] : null, p = V(0, 0, 0), q = new THREE.Quaternion(); if (h) { h.c.getWorldPosition(p); h.c.getWorldQuaternion(q); return { p: p.add(V(0, 0.035, -0.055).applyQuaternion(q)), q }; }
    if (xr.on) { renderer.xr.getCamera().matrixWorld.decompose(p, q, V(0, 0, 0)); near = 0.42; } else { p.copy(goal.p); q.copy(goal.q); if (camera.aspect < 0.8) near *= 0.92; } return { p: p.add(V(0, xr.on ? -0.06 : 0.012, -near).applyQuaternion(q)), q };
  }
  const grab = (o, kind, from) => { held = { o, kind, from }; spin.x = spin.y = spin.vx = 0; };

  // ---- Words and buttons for a screen. A headset needs none: hands do all of this.
  let mode = 'busy', state = { hint: '', acts: [] }; const tell = (more = {}) => { state = { ...state, ...more }; on.ui({ mode, spot, playing: mode === 'level', ...state }); };
  const ui = (m, hint, ...acts) => { mode = m; tell({ hint, acts: acts.filter(Boolean).map(([label, run]) => ({ label, run: () => { S.wake(); run(); } })) }); }, say = (hint) => tell({ hint });
  const guard = (fn) => async (...a) => { if (mode === 'busy' || dead) return; mode = 'busy'; tell({ acts: [] }); try { await fn(...a); } catch (e) { if (dead) return; console.error('[room]', e); held = null; ui('desk', 'Something slipped. Nothing you own was touched.', ['Back to the desk', desk]); } };
  /** Hand over from one guarded step to the next. */
  const then = (fn, ...a) => { mode = 'free'; return fn(...a); };

  const looks = new Map(), lookOf = (c) => { if (!looks.has(c.sleeve)) looks.set(c.sleeve, readCover(c.sleeve, c.art)); return looks.get(c.sleeve); };
  const listenTo = (c) => S.play(c.audio, LISTEN[c.rarity], 45), named = (c) => `${shortTitle(c.title)}. ${c.loan ? 'On loan today.' : `${c.topper ? 'Box Topper' : c.rarity[0].toUpperCase() + c.rarity.slice(1)}, ${c.still ? '' : 'number '}${c.copyText}.`}`;
  let mat = [], pack = null, inside = null, stand = null; // stand: the card on the easel
  const shelve = () => box.packs.forEach((m, i) => { m.visible = boxed ? i >= 24 - Math.min(24, packs.length) : i >= 24 - Math.min(5, packs.length); });

  function desk() {
    S.stop(); room.wear(null); go('packs'); idle(); const any = mat.some(Boolean), open = box.lid.rotation.x < -1;
    const lead = packs.length ? (boxed && !open ? ['Open the hobby box', openBox] : ['Take a pack', () => takePack()]) : null, today = stand?.copy_.loan ? ['Pick up today’s song', () => pickUp(stand)] : null;
    ui('desk', packs.length ? (boxed && !open ? `Your hobby box. ${packs.length} packs${topperCard ? ', and a card found nowhere else' : ''}.` : `${packs.length} ${packs.length === 1 ? 'pack' : 'packs'} to open.`) : any ? 'Pick up a card to play it, or file them in the binder.' : today ? 'Nothing sealed right now. Today’s song is on the stand.' : 'Nothing sealed right now.', lead, any ? ['File them all', fileAll] : null, lead ? null : today, lead || any ? null : ['Open the binder', openBinder], lead || xr.on ? null : ['Get packs', on.shop]);
  }

  const easelPose = () => { const e = world(easel); return { p: e.p.add(V(0, 0.052, 0)), q: e.q.multiply(new THREE.Quaternion().setFromEuler(tmpE.set(-0.24, 0, 0))) }; }, toEasel = (o, d) => { const e = easelPose(); easel.visible = true; stand = o; return fly(o, e.p, e.q, d); };
  const openBox = guard(async () => {
    S.wake(); go('packs'); S.thud(); await tween(0.16, (k) => { box.position.y = TOP + Math.sin(k * Math.PI) * 0.006; }); S.paper(1, 1400); tween(0.75, (k) => { box.lid.rotation.x = -2.05 * pop(k); }).then(() => S.snap(0.8)); await wait(0.3); S.paper(0); shelve();
    box.packs.forEach((m) => tween(0.35, (k) => { m.position.y = m.userData.home.y + 0.014 * pop(k); })); room.wall.flare.value = 0.8; burst(world(box).p.add(V(0, 0.12, 0)), ['#ffb800', '#ff7a00', '#1673ff', '#ff2a86'], 60, 0.4);
    if (topperCard) { const c = topperCard, o = await makeCard(c), b = world(box); topperCard = null; on.opened(packs.length, false, []); stand?.dispose(); stand = null; scene.add(o); o.position.copy(b.p).add(V(0, 0.06, 0)); o.quaternion.copy(b.q).multiply(FLIP); S.win(2); rays.position.copy(b.p).add(V(0, 0.2, -0.03)); rays.quaternion.copy(goal.q); rays.material.color.set('#ffb800'); rayTo = 0.55; const h = handPose(0.3); await fly(o, h.p, h.q.clone().multiply(FLIP), 0.7, 0.05); await fly(o, h.p, h.q, 0.4, 0); burst(h.p, ['#ffe9a0', '#ffb800', '#c98a1c'], 80); say(`Your Box Topper: ${shortTitle(c.title)}, ${c.copyText}. It isn’t out yet.`); await wait(2); rayTo = 0; await toEasel(o, 0.6); }
    then(desk);
  });

  const takePack = guard(async (from) => {
    S.wake(); if (mat.some(Boolean)) await sweep(); if (!packs.length) return then(desk); go('packs'); const m = from ?? box.packs.find((x) => x.visible), list = packs.shift(), w = world(m); shelve(); pack = makePack(); pack.position.copy(w.p); pack.quaternion.copy(w.q); scene.add(pack); S.flick();
    foils ??= on.foils().then((f) => (prizes = f), () => ({})); inside = { cards: list, objs: Promise.all(list.map((c) => makeCard(c, best(c.songId)))), foils: [] }; { const me = inside; foils.then(() => { me.foils = list.map((c) => prizes[c.id]).filter(Boolean); }); } list.forEach(lookOf); grab(pack, 'pack'); ui('pack', 'Drag to turn it. Pull it open when you’re ready.', ['Pull it open', rip]);
  });

  // ---- The unwrap, then one card at a time, then the foil behind each Legendary
  let anchor = null, stack = [], idx = 0, foil = null;
  const rip = guard(async () => {
    go('show'); const p = held.o; held = null; anchor = handPose(0.27); const objs = await inside.objs; S.wake(); S.stop();
    tween(0.12, (k) => p.scale.set(1 + 0.04 * Math.sin(k * Math.PI), 1 - 0.05 * Math.sin(k * Math.PI), 1)); await fly(p, anchor.p, anchor.q.clone().multiply(FLIP), 0.36, 0.02);
    stack = objs; objs.forEach((o, i) => { o.position.copy(anchor.p).add(V(0, 0, -0.0009 * i).applyQuaternion(anchor.q)); o.quaternion.copy(anchor.q).multiply(FLIP); o.rotateZ((i % 2 ? 1 : -1) * 0.012 * i); scene.add(o); });
    S.paper(1, 1700); buzz(0.5, 60); let c = 0; const cue = [[T.ends[0], 1], [T.right[0], 0.8], [T.left[0], 0.95]]; await tween(T.end, (k) => { const u = k * T.end; while (c < 3 && u >= cue[c][0]) { S.snap(cue[c++][1]); buzz(0.7, 40); } p.open(u, u); if (u > T.go) S.paper(1 - (u - T.go) / (T.end - T.go), 1700); }); S.paper(0); p.removeFromParent(); p.dispose(); pack = null; idx = -1; await reveal();
  });
  async function reveal() {
    idx++; const o = stack[idx], c = o.copy_, tier = tierOf(c), last = idx === stack.length - 1, big = last && tier > 1, L = await lookOf(c), back = anchor.q.clone().multiply(FLIP);
    stack.slice(idx + 1).forEach((x, i) => fly(x, anchor.p.clone().add(V(0.082 + (i % 2 ? 1 : -1) * 0.002 * i, -0.012, -0.07 - 0.001 * i).applyQuaternion(anchor.q)), back, 0.25, 0)); await fly(o, anchor.p.clone().add(V(0, 0, 0.02).applyQuaternion(anchor.q)), back, 0.22, 0);
    if (big) { S.stop(); say('Last card.'); const p0 = o.position.clone(), n = tier > 2 ? 3 : 2; for (let i = 0; i < n; i++) S.beat(i * 0.42); tween(0.42 * n, (k) => { room.lamp.intensity = LAMP * (1 - 0.8 * k); room.wall.dim.value = 1 - 0.82 * k; });
      await tween(0.42 * n, (k) => { const a = (calm ? 0 : 0.0022) * (0.3 + k); o.position.copy(p0).add(V((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, 0).applyQuaternion(anchor.q)); if (Math.random() < 0.14) buzz(0.25 + 0.6 * k, 20); }); o.position.copy(p0); }
    room.wear(L); S.flick(); await tween(big ? 0.42 : 0.26, (k) => { o.quaternion.copy(back).multiply(tmpQ.setFromAxisAngle(V(0, 1, 0), -Math.PI * (big ? pop(k) : out(k)))); }); S.snap(big ? 1 : 0.5);
    if (big) { S.win(tier); buzz(1, 220); burst(o.position, [...L.lanes, L.light, tier > 3 ? '#ffffff' : '#ffd24a'], tier > 2 ? 150 : 70, tier > 2 ? 0.75 : 0.5); rays.position.copy(o.position).add(V(0, 0, -0.03).applyQuaternion(anchor.q)); rays.quaternion.copy(anchor.q); rays.material.color.set(tier > 3 ? L.light : tier > 2 ? '#ffc02a' : L.accent); rayTo = tier > 2 ? 0.8 : 0.45; room.wall.flare.value = tier > 2 ? 2.2 : 1; const fl = o.front.material.uniforms.flash.value; fl.setScalar(0.9); tween(0.7, (k) => { fl.setScalar(0.9 * (1 - k)); room.lamp.intensity = LAMP * (0.2 + 0.8 * k); room.wall.dim.value = 0.18 + 0.82 * k; }); }
    listenTo(c); held = { o, kind: 'show' }; spin.x = spin.y = 0; cardBoard(o); const more = last && inside.foils.length > 0; ui('reveal', named(c) + (more ? ' There’s foil behind it.' : ''), [last ? (more ? 'Look behind it' : 'Lay them out') : 'Next card', next]);
  }
  const next = guard(async () => { const o = stack[idx], s = room.spot(idx); held = null; rayTo = 0; mat[idx] = o; o.homeSpot = idx; fly(o, s.p, s.q, 0.42, 0.05).then(() => S.flick()); await wait(0.12); if (idx < stack.length - 1) return reveal(); await Promise.race([foils, wait(4)]); if (inside.foils.length) return stick(); await wait(0.35); finishPack(); });
  const finishPack = () => { on.opened(packs.length, !!topperCard, inside.cards); then(desk); };
  async function stick() { S.stop(); const prize = inside.foils.shift(), F = FOIL_PRIZES[prize]; foil = makeFoil(F.art, F.heat); foil.prize = prize; const h = anchor; foil.position.copy(h.p).add(V(0, -0.16, -0.05).applyQuaternion(h.q)); foil.quaternion.copy(h.q); foil.rotateX(-1.2); scene.add(foil); foil.scale.setScalar(xr.on ? 1 : Math.min(1, camera.aspect * 0.9)); await fly(foil, h.p.clone().add(V(0, 0, 0.02).applyQuaternion(h.q)), h.q, 0.5, 0.03, pop); S.snap(0.9); ui('foil', 'A stick of foil where the gum used to be. Rub it.', ['Rub it for me', autoRub]); }
  const rubAt = (p) => { const L = foil.rub(p); if (L) { S.paper(Math.min(1, 0.35 + L * 2), 5200); if (Math.random() < 0.4) buzz(0.25, 12); } };
  const autoRub = guard(async () => { mode = 'autofoil'; say('Watch the metal take the colour.'); await tween(3, (k) => { const q = k * 5, r = Math.min(4, q | 0), f = q - r, x = (r % 2 ? 1 - 2 * f : 2 * f - 1) * 2.2; rubAt(foil.localToWorld(V(x * 0.026, (0.82 - r * 0.41) * 0.026, 0))); }); if (mode === 'autofoil') await foilDone(); });
  async function foilDone() { if (mode === 'busy') return; mode = 'busy'; tell({ acts: [] }); foil.lift(); S.paper(0); await tween(0.6, () => foil.finish(0.16)); const F = FOIL_PRIZES[foil.prize], n = prizeSparks(foil.prize); S.paper(0.7, 3000); await tween(0.9, (k) => foil.peel(ease(k))); S.paper(0); S.win(3); burst(foil.position, ['#ffe14a', '#ff7ab0', '#ffffff'], 90); say(`You got ${F.name}. ${F.paid}`); await wait(1.6);
    if (!xr.on) go('packs'); if (n) { sparks += n; foil.prize = null; const j = world(jar).p.add(V(0, 0.07, 0)); for (let i = 0; i < 14; i++) S.spark(i); tween(0.5, (k) => foil.scale.setScalar(1 - 0.95 * k)); await fly(foil, j, foil.quaternion, 0.55, 0.08); jar.set(sparks); burst(j, ['#ffd24a', '#ffffff'], 30, 0.2); } else await fly(foil, foil.position.clone().add(V(0, 0.3, 0)), foil.quaternion, 0.4, 0); foil.removeFromParent(); foil = null; await wait(0.3); if (inside.foils.length) { go('show'); return stick(); } finishPack(); }

  // ---- A card in your hand
  const pickUp = guard(async (o) => { S.wake(); S.flick(); const from = o === stand ? 'stand' : 'mat'; if (from === 'mat') mat[o.homeSpot] = null; await holdCard(o, from); });
  async function holdCard(o, from) { grab(o, 'card', from); cardBoard(o); if (!o.copy_.topper) listenTo(o.copy_); room.wear(await lookOf(o.copy_)); holdUI(); }
  function holdUI() { const o = held.o, c = o.copy_, on_ = held.from === 'stand'; ui('hold', named(c) + ' Drag to turn it over.', ['Put it in the PIM', insert], xr.on || c.topper ? null : ['Play the main game', () => { S.stop(); on.mainGame(c.songId, c.sleeve); }], c.loan ? null : ['File it in the binder', () => file()], on_ || held.from === 'mat' ? [on_ ? 'Back on the stand' : 'Put it down', drop] : null); }
  const drop = guard(async () => { const o = held.o, f = held.from; held = null; S.stop(); if (f === 'stand') await toEasel(o, 0.45); else { const i = o.homeSpot ?? Math.max(0, mat.findIndex((x) => !x)), s = room.spot(i); mat[i] = o; o.homeSpot = i; await fly(o, s.p, s.q, 0.4, 0.05); } S.flick(); then(desk); });
  async function intoBinder(o, quick) { const c = o.copy_, at = binder.find(c); if (!at) { loose.delete(c.id); o.dispose(); return; } facePage(at.page % 2); if (binder.goTo(at)) { S.paper(0.5, 1200); await wait(0.55); S.paper(0); } const s = binder.place(at); await fly(o, s.p, s.q, quick ? 0.3 : 0.55, 0.05); loose.delete(c.id); await binder.out(c.id, false); S.snap(0.4); if (o === stand) { stand = null; easel.visible = false; } o.dispose(); }
  const file = guard(async (o = held.o) => { held = null; S.stop(); go('binder'); await intoBinder(o); then(openBinder); });
  async function sweep() { const list = mat.filter(Boolean); mat = []; for (const o of list) await intoBinder(o, true); }
  const fileAll = guard(async () => { S.stop(); go('binder'); await sweep(); then(openBinder); });
  const leaf = (d) => { if (tall() && half === (d > 0 ? 0 : 1)) { facePage(d > 0 ? 1 : 0); S.flick(); return; } if (binder.turn(d)) { facePage(d > 0 ? 0 : 1); S.paper(0.55, 1300); S.flick(); setTimeout(() => S.paper(0), 420); buzz(0.2, 30); } };
  function openBinder() { S.stop(); room.wear(null); go('binder'); idle(); ui('binder', cards.length ? 'Pick a card to pull it out. The tabs switch sets.' : 'Every card you get goes in here.', ['Next page', () => leaf(1)], ['Previous page', () => leaf(-1)], ...[['gen-1', 'Gen 1'], ['gen-0', 'Gen 0'], ['bombshell', 'Bombshells']].filter(([id]) => id !== binder.set()).map(([id, label]) => [label, () => section(id)])); }
  const section = (id) => { binder.section(id); facePage(1); S.paper(0.4, 1300); S.flick(); setTimeout(() => S.paper(0), 200); openBinder(); };
  const fromBinder = guard(async (at) => { const c = inBook(at.key).find((x) => !binder.isOut(x.id)), s = binder.place(at), o = await makeCard(c, best(c.songId)); o.position.copy(s.p); o.quaternion.copy(s.q); scene.add(o); binder.out(c.id, true); S.wake(); S.flick(); buzz(0.4, 30); await holdCard(o, 'binder'); });

  // ---- The board and the wall
  const idle = () => board.show(boardIdle(cards, packs.length, bests.last ?? null));
  function cardBoard(o) { if (!xr.on) go('show'); const c = o.copy_, b = best(c.songId); board.show(['*' + shortTitle(c.title), c.loan ? 'On loan today' : c.still ? c.copyText : [c.topper ? 'Box Topper' : c.rarity, c.copyText], b ? ['Best', b.acc.toFixed(2) + '%'] : 'Not played here yet', b ? ['Score', num(b.score)] : '', b ? ['Record', '*' + metalOf(b.acc)] : '']); }
  function scores() { S.stop(); go('scores'); if (!held) idle(); ui('scores', 'Clear a song and its record goes on the wall. 80% turns it silver, 93% gold.', ['Back to the desk', desk]); }
  const askCard = () => { S.stop(); go('pim'); ui('pim', 'Stand any card in the slot and its level starts.', ['Get a card', () => (cards.length ? openBinder() : desk())]); };

  // ---- Card in, level on
  let level = null, seated = null, levelScene = null; const pimQ = () => pim.getWorldQuaternion(new THREE.Quaternion());
  const insert = guard(async () => {
    const o = held.o, c = o.copy_, from = held.from, name = shortTitle(c.title).toUpperCase(); held = null; seated = { o, from }; if (o === stand) stand = null; S.wake(); S.stop(); go('pim'); const q = pimQ(); await fly(o, world(pim.slot).p, q, 0.6, 0.05); S.flick(); await wait(0.12); S.motor(0.5); buzz(0.4, 200); await fly(o, world(pim.seat).p, q, 0.5, 0); S.clunk(); buzz(1, 60);
    const L = await lookOf(c), tint = (pim.tint = L.accent), b = best(c.songId), sub = b ? `Best ${b.acc.toFixed(1)}%  ${num(b.score)}` : 'First time playing'; room.wear(L); pim.record.art(tex(c.sleeve)); pim.spinning = 0.25; const refuse = async (big, small) => { pim.say(big, small, 0, tint); await wait(2); await eject(); giveBack(); };
    if (c.topper) return refuse('NOT OUT YET', `It opens ${c.corner}. You’re first in line.`);
    pim.say(name, sub, 0.02, tint); say('The PIM is reading your card.'); level = new Level(renderer, L, c.songId, ended);
    try { await Promise.all([level.load((p) => pim.say(name, sub, p / 100, tint)), wait(0.8)]); } catch (e) { const locked = e?.code === 'locked'; if (!locked) console.warn('[room] level', e); level?.dispose(); level = null; if (dead) return; return refuse(locked ? 'NOT OUT YET' : 'CAN’T READ IT', locked ? 'This song opens on its day.' : 'The song didn’t load. Try once more.'); }
    for (let i = 0; i < 3; i++) { pim.press(i, L.lanes[i]); pim.keys[i].hold = true; S.key(i); buzz(0.5, 30); await wait(0.34); } pim.spinning = 1; await tween(0.55, (k) => pim.armTo(ease(k))); S.snap(0.3); say(''); await dive(L);
  });
  /** The record lifts off the deck and becomes the world. */
  async function dive(L) {
    const r = pim.record, s0 = r.scale.x; scene.attach(r); const p0 = r.position.clone(), q0 = r.quaternion.clone(), k0 = r.scale.x, v = handPose(0.27); pim.armTo(0); S.swell(1.5); pim.spinning = 3; fade.color = L.background; await tween(1.5, (k) => { const a = ease(Math.min(1, k * 1.55)), z = Math.max(0, (k - 0.5) / 0.5); r.position.lerpVectors(p0, v.p, a); r.position.y += Math.sin(a * Math.PI) * 0.08; r.quaternion.slerpQuaternions(q0, v.q, a); r.scale.setScalar(k0 * (1 + 0.1 * a + 5 * z * z * z)); room.wall.dim.value = 1 - 0.9 * a; room.lamp.intensity = LAMP * (1 - 0.85 * a); fade.v = Math.max(0, (k - 0.82) / 0.18); });
    pim.spinning = 0; pim.keys.forEach((k) => { k.hold = false; }); pim.add(r); r.scale.setScalar(s0); r.position.copy(pim.recordHome); r.rotation.set(-Math.PI / 2, 0, 0);
    xr.pads.forEach((p) => { p.body.visible = p.line.visible = false; }); levelScene = level.stage.scene; levelVeil = makeVeil(); levelScene.add(levelVeil); mode = 'level'; tell({ acts: [], auto: false, canSkip: true, hint: matchMedia('(pointer:coarse)').matches ? 'Tap left, middle or right as each note reaches you. Keep a finger down for circles.' : 'A, S and D cut left, middle and right. Hold the key for circles.' }); await level.start(); await tween(0.9, (k) => { fade.v = 1 - k; }); setTimeout(() => { if (mode === 'level') say(''); }, 6500);
  }
  async function ended(r) {
    mode = 'busy'; await tween(0.5, (k) => { fade.v = k; }); if (dead) return; const L = level.look, k = r.songId, title = shortTitle(r.title).toUpperCase(), hands = xr.on || r.moved > 5; level.dispose(); level = levelScene = levelVeil = null; tell({ hint: '', acts: [] }); xrRoom(); room.wall.dim.value = 1; room.lamp.intensity = LAMP; room.wear(L); go('scores'); eye.p.copy(goal.p); eye.q.copy(goal.q);
    const was = best(k), save = r.full ? saveRun(hands ? 'hands' : 'keys', k, r.title, { acc: r.acc, score: r.score, combo: r.combo }) : null; if (save) bests = save.bests; const m = metalOf(r.acc); pim.say(title, `${r.acc.toFixed(1)}%  ${num(r.score)}`, 0, L.accent); board.show([]); await tween(0.6, (x) => { fade.v = 1 - x; });
    const note = r.why === 'lost' ? '*Signal lost' : r.why === 'eject' ? '*Card ejected early' : r.assisted ? '*Demo run, not saved' : r.skipped ? '*Last stage only' : save.isBest ? `*New best  ${m} record` : ['Your best', save.before.acc.toFixed(2) + '%'], lines = ['*' + title, ['Accuracy', r.acc.toFixed(2) + '%'], ['Score', num(r.score)], ['In a row', String(r.combo)]]; board.show([...lines, r.moved ? ['Hands moved', r.moved + ' m'] : note]); await wait(1.5); if (r.moved) board.show([...lines, note]);
    const peg = pegs[k]; if (r.why === 'done' && peg && !(was && metalOf(was.acc) === m && r.full)) { const { rec, g } = peg; rec.metal(m); rec.visible = true; const to = rec.position.clone(), st = g.worldToLocal(V(0, 1.6, -0.9)); await tween(0.9, (x) => { const e = ease(x); rec.position.lerpVectors(st, to, e); rec.spin.rotation.z = (1 - e) * 12; rec.scale.setScalar(1.6 - 0.6 * e); }); S.clunk(); S.win(m === 'gold' ? 4 : m === 'silver' ? 2 : 1); burst(g.getWorldPosition(V(0, 0, 0)), m === 'gold' ? ['#ffe9a0', '#ffb800'] : m === 'silver' ? ['#ffffff', '#c7ccd6'] : L.lanes, 90, 0.9); }
    binder.repaint(); seated.o.score(best(k)); ui('after', r.why === 'done' ? `${r.acc.toFixed(1)}% on ${shortTitle(r.title)}.` : r.why === 'lost' ? 'You lost the signal. The card is still in.' : 'The card is still in.', ['Play it again', again], ['Take the card back', takeBack]);
  }
  const again = guard(async () => { held = { o: seated.o, from: seated.from }; seated.o.position.copy(world(pim.slot).p); await then(insert); });
  async function eject() { S.motor(0.35); await fly(seated.o, world(pim.slot).p, pimQ(), 0.35, 0); S.clunk(); pim.say('INSERT CARD', 'Any card is a level'); pim.record.art(null); pim.tint = null; pim.spinning = 0; }
  const giveBack = () => { const { o, from } = seated; seated = null; if (from === 'stand') { easel.visible = true; stand = o; } grab(o, 'card', from); cardBoard(o); holdUI(); }, takeBack = guard(async () => { hang(); go('pim'); await wait(0.45); await eject(); giveBack(); });

  // ---- Pointing at things, with a mouse, a finger or a hand
  const ray = new THREE.Raycaster(); ray.far = 4;
  function targets() {
    const L = [], add = (m, f) => m && L.push([m, f]), cardHit = (o) => o.children[0]; if (mode === 'pack' && pack) add(pack.hit, () => rip()); if (mode === 'reveal') stack.forEach((o) => add(cardHit(o), () => next()));
    if (['room', 'desk', 'binder', 'scores', 'pim'].includes(mode)) { const near = spot === 'packs' || xr.on, shut = boxed && box.lid.rotation.x > -1, deskOr = (f) => () => (near ? f() : desk()); mat.forEach((o) => o && add(cardHit(o), () => pickUp(o))); if (stand) add(cardHit(stand), deskOr(() => pickUp(stand)));
      box.packs.forEach((m) => m.visible && !shut && add(m, deskOr(() => takePack(m)))); add(box.hit, deskOr(() => (packs.length ? (shut ? openBox() : takePack()) : xr.on ? 0 : on.shop()))); add(spareBox.hit, deskOr(() => (xr.on ? 0 : on.shop()))); binder.tabs.forEach((t) => add(t, () => section(t.section)));
      add(binder.hit, (h) => { if (spot !== 'binder' && !xr.on) return openBinder(); const a = binder.at(h.point); if (a.key && inBook(a.key).some((c) => !binder.isOut(c.id))) fromBinder(a); else leaf(a.left ? -1 : 1); }); add(pim.hit, () => { S.wake(); if (spot !== 'pim' && !xr.on) return askCard(); const i = Math.floor(Math.random() * 3); pim.press(i, '#ffb800'); S.key(i); }); add(board.children[2], scores); }
    if (mode === 'hold') { add(pim.hit, () => insert()); if (!held.o.copy_.loan) add(binder.hit, () => file()); } if (mode === 'after') add(pim.hit, takeBack); return L;
  }
  function cast(origin, dir) { ray.set(origin, dir); const L = targets(), hits = ray.intersectObjects(L.map((l) => l[0]), false); if (!hits.length) return null; return { hit: hits[0], obj: hits[0].object, fn: L.find((l) => l[0] === hits[0].object)[1] }; }
  const mouse = new THREE.Vector2(), castMouse = (e) => { const r = canvas.getBoundingClientRect(); mouse.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(mouse, camera); return cast(ray.ray.origin.clone(), ray.ray.direction.clone()); };
  const foilPoint = () => new THREE.Ray(ray.ray.origin, ray.ray.direction).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(V(0, 0, 1).applyQuaternion(foil.quaternion), foil.position), V(0, 0, 0)); let down = null, hover = null;
  listen(canvas, 'pointerdown', (e) => { S.wake(); if (mode === 'level' || mode === 'busy') return; down = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, far: 0 }; try { canvas.setPointerCapture(e.pointerId); } catch { /* a test's pointer */ } if (mode === 'foil') { castMouse(e); const p = foilPoint(); if (p) rubAt(p); } });
  listen(canvas, 'pointermove', (e) => { if (mode === 'level') { canvas.style.cursor = ''; return; } if (!down) { if (e.pointerType === 'mouse') { const h = castMouse(e); canvas.style.cursor = mode !== 'foil' && !held && h ? 'pointer' : 'grab'; hover = h?.obj ?? null; } return; } const dx = e.clientX - down.lx, dy = e.clientY - down.ly; down.lx = e.clientX; down.ly = e.clientY; down.far = Math.max(down.far, Math.hypot(e.clientX - down.x, e.clientY - down.y));
    if (mode === 'foil') { castMouse(e); const p = foilPoint(); if (p) rubAt(p); } else if (held) { spin.y += dx * 0.011; spin.vx = Math.max(-0.09, Math.min(0.09, dx * 0.011)); spin.x = Math.max(-0.9, Math.min(0.9, spin.x + dy * 0.007)); } else if (down.far > 6) { yaw = Math.max(-2.3, Math.min(2.3, yaw + dx * 0.0028)); pitch = Math.max(-0.6, Math.min(0.7, pitch + dy * 0.0024)); } });
  const up = (e) => { if (!down) return; const click = down.far < 7 && e.type === 'pointerup'; down = null; if (mode === 'foil') { foil.lift(); S.paper(0); return; } if (click) { const h = castMouse(e); h?.fn(h.hit); } }; listen(canvas, 'pointerup', up); listen(canvas, 'pointercancel', up);
  listen(window, 'keydown', (e) => { if (mode === 'level') { if (e.key === 'Escape') level.finish('eject'); return; } if (e.target?.closest?.('button,a,input,textarea,select') || document.querySelector('[role=dialog]')) return; if (mode === 'binder' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) leaf(e.key === 'ArrowRight' ? 1 : -1); else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); state.acts[0]?.run(); } });

  // ---- In a headset: pinch or pull the trigger to take something, and it stays in that hand
  xr.pads.forEach((p) => {
    p.line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(0, 0, -0.03), V(0, 0, -0.5)]), new THREE.LineBasicMaterial({ color: '#ffe11c', transparent: true, opacity: 0.5 })); p.c.add(p.line); p.body = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.07, 6, 16).rotateX(Math.PI / 2), std('#1d0c30', 0.3, 0.4)); p.g.add(p.body); p.view = new HandView(scene, new THREE.Color(p.i ? '#1673ff' : '#ff7a00'));
    listen(p.c, 'connected', (e) => { p.src = e.data; p.body.visible = !e.data.hand; }); listen(p.c, 'disconnected', () => { p.src = null; p.pinch = false; });
    listen(p.c, 'selectstart', () => { p.pinch = true; p.at = performance.now(); if (!xr.on || ['level', 'busy', 'foil', 'autofoil'].includes(mode)) return; if (mode === 'pack') { if (xr.pads.every((q) => q.pinch)) xr.pull = { d: xr.pads[0].c.position.distanceTo(xr.pads[1].c.position) }; return; } const h = cast(p.c.getWorldPosition(V(0, 0, 0)), V(0, 0, -1).applyQuaternion(p.c.getWorldQuaternion(new THREE.Quaternion()))); xr.hold = p.i; if (h) h.fn(h.hit); else if (mode === 'reveal') next(); else if (mode === 'hold') held.from === 'binder' ? file() : drop(); else if (mode === 'after') takeBack(); });
    listen(p.c, 'selectend', () => { p.pinch = false; if (mode === 'pack' && !xr.pull && performance.now() - p.at < 260) rip(); if (xr.pull) { xr.pull = null; pack?.strain(0); } if (mode === 'foil') foil?.lift(); });
  });
  function xrRoom() { xr.pads.forEach((p) => { scene.add(p.c, p.g, p.h); p.body.visible = !p.src?.hand; }); }
  function xrFrame(dt) {
    for (const p of xr.pads) { const J = p.h.joints; p.view.update(p.src?.hand && J && p.h.visible ? J : null, dt); p.line.visible = !held && mode !== 'busy' && !!p.src; }
    if (mode === 'pack' && xr.pull) { const k = (xr.pads[0].c.position.distanceTo(xr.pads[1].c.position) - xr.pull.d) / 0.11; pack.strain(Math.max(0, Math.min(1, k))); S.paper(Math.max(0, Math.min(1, k)), 1500); if (k >= 1) { xr.pull = null; rip(); } }
    if (mode === 'foil' && foil) for (const p of xr.pads) { const w = p.src?.hand && p.h.joints?.['index-finger-tip'] ? p.h.joints['index-finger-tip'].getWorldPosition(V(0, 0, 0)) : p.c.getWorldPosition(V(0, 0, 0)), l = foil.worldToLocal(w.clone()); if (Math.abs(l.z) < 0.028 && Math.abs(l.x) < 0.07) rubAt(w); }
    if (mode === 'hold' && held && held.o.position.distanceTo(world(pim.slot).p) < 0.09) insert();
  }
  async function enterVR() { S.wake(); const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'hand-tracking'] }); s.addEventListener('end', () => { xr.on = false; xr.hold = null; if (dead) return; if (level) level.finish('eject'); tell({ inVR: false }); resize(); if (['desk', 'binder', 'pim', 'scores'].includes(mode)) desk(); }); s.addEventListener('visibilitychange', () => level?.pause(s.visibilityState !== 'visible')); await renderer.xr.setSession(s); xr.on = true; tell({ inVR: true }); if (mode === 'room') desk(); }

  // ---- Every frame
  function resize() { if (renderer.xr.isPresenting) return; const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = camera.aspect < 0.8 ? 58 : 46; camera.updateProjectionMatrix(); facePage(half); aim(); level?.resize(); } { const ro = new ResizeObserver(resize); ro.observe(canvas); undo.push(() => ro.disconnect()); }
  listen(document, 'visibilitychange', () => { if (document.hidden) { S.stop(); level?.pause(true); } else level?.pause(false); });
  let was = 0, clock = 0, manual = false; const pq = new THREE.Quaternion();
  function frame(now, skip) {
    const dt = Math.min(0.05, Math.max(0, (now - was) / 1000)); was = now; clock += dt; for (const t of [...tweens]) { t.t += dt; const k = t.dur ? Math.min(1, t.t / t.dur) : 1; t.fn(k); if (k >= 1) { tweens.delete(t); t.ok(); } }
    if (levelScene && level) { level.frame(dt); if (!levelScene) return; levelVeil.material.color.set(fade.color); levelVeil.material.opacity = fade.v; levelVeil.visible = fade.v > 0.003; levelVeil.position.setFromMatrixPosition((xr.on ? renderer.xr.getCamera() : level.stage.flatCamera).matrixWorld); if (!skip) renderer.render(levelScene, level.stage.flatCamera); return; }
    if (!xr.on) { const k = 1 - Math.exp(-dt * 6); eye.p.lerp(goal.p, k); eye.q.slerp(goal.q, k); camera.position.copy(eye.p); camera.quaternion.setFromAxisAngle(V(0, 1, 0), -yaw).multiply(eye.q).multiply(pq.setFromAxisAngle(V(1, 0, 0), -pitch)); camera.updateMatrixWorld(); } else xrFrame(dt);
    if (held) { const h = held.kind === 'show' ? { p: anchor.p.clone().add(V(0, 0, 0.02).applyQuaternion(anchor.q)), q: anchor.q.clone() } : handPose(held.kind === 'pack' ? 0.27 : 0.25), k = 1 - Math.exp(-dt * 11); if (!down) { spin.y += spin.vx; spin.vx *= Math.exp(-dt * 7); if (Math.abs(spin.vx) < 0.02) spin.y += (Math.round(spin.y / Math.PI) * Math.PI - spin.y) * Math.min(1, dt * 5); spin.x *= Math.exp(-dt * 4); } const sw = calm ? 0 : 0.05; h.q.multiply(pq.setFromEuler(tmpE.set(spin.x + Math.sin(clock * 0.9) * sw, spin.y + Math.sin(clock * 0.7) * sw * 1.6, 0))); held.o.position.lerp(h.p, k); held.o.quaternion.slerp(h.q, k); }
    if (foil) { foil.tick(dt); if (mode === 'foil') { if (!down && !xr.on) S.paper(0); if (foil.cover > 0.86) foilDone(); } }
    if (mode !== 'busy') mat.forEach((o, i) => { if (o) o.position.y += (room.spot(i).p.y + (hover === o.children[0] ? 0.008 : 0) - o.position.y) * Math.min(1, dt * 12); });
    let any = false; bits.forEach((b, i) => { if (b.life <= 0) { if (!b.off) { dm.position.set(0, -9, 0); dm.scale.setScalar(0); dm.updateMatrix(); flakes.setMatrixAt(i, dm.matrix); b.off = any = true; } return; } b.off = false; any = true; b.life -= dt; b.v.y -= 0.75 * dt; b.v.multiplyScalar(1 - 1.5 * dt); b.p.addScaledVector(b.v, dt); dm.position.copy(b.p); dm.rotation.set(b.r.x + b.life * b.r.z, b.r.y + b.life * b.r.z * 0.7, 0); dm.scale.setScalar(Math.min(1, Math.max(0, b.life * 2))); dm.updateMatrix(); flakes.setMatrixAt(i, dm.matrix); }); if (any) flakes.instanceMatrix.needsUpdate = true;
    rays.material.opacity += (rayTo - rays.material.opacity) * Math.min(1, dt * 7); rays.visible = rays.material.opacity > 0.01; rays.rotateZ(dt * 0.25); room.update(dt, clock); board.update(dt); jar.update(dt, clock); binder.update(dt); pim.update(dt, clock, pim.tint); S.tick();
    veil.position.setFromMatrixPosition((xr.on ? renderer.xr.getCamera() : camera).matrixWorld); veil.material.color.set(fade.color); veil.material.opacity = fade.v; veil.visible = fade.v > 0.003; if (!skip) renderer.render(scene, camera);
  }

  // ---- Open the door
  {
    shelve(); if (packs.length && !boxed) { box.lid.rotation.x = -2.05; box.packs.forEach((m) => { m.position.y += 0.014; }); } hang(); board.show([]); xrRoom(); resize(); go(packs.length ? 'packs' : 'room'); eye.p.copy(goal.p).add(V(0, 0.1, 0.5)); eye.q.copy(goal.q); idle();
    binder.repaint(); if (data.loan) makeCard(data.loan, best(data.loan.songId)).then((o) => { if (dead || stand || topperCard) return o.dispose(); scene.add(o); toEasel(o, 0); if (mode === 'desk') desk(); }).catch(() => {});
    renderer.setAnimationLoop((t) => { if (!manual) frame(t); }); tween(1.1, (k) => { fade.v = 1 - ease(k); }); if (packs.length) desk(); else ui('room', 'This is the back room. Everything you own is within reach.', ['Sit down at the desk', () => desk()]);
  }

  const places = { packs: () => desk(), binder: () => openBinder(), pim: askCard, scores };
  return {
    /** Look at packs, binder, pim or scores. A card in your hand goes with you. */
    async look(where) { S.wake(); if (mode === 'hold') { if (where === 'pim') return insert(); if (where === 'binder' && !held.o.copy_.loan) return file(); await (held.from === 'binder' ? file() : drop()); } if (['room', 'desk', 'binder', 'pim', 'scores'].includes(mode)) places[where](); },
    enterVR, volume: S.volume, eject: () => level?.finish('eject'), skip: () => { level?.skip(); tell({ canSkip: false }); canvas.focus(); }, auto: () => { if (level) { level.auto = !level.auto; level.assisted = true; tell({ auto: level.auto }); } },
    /** The collection changed: a load finished, or a pack paid out. */
    update(more) { if (more.cards) { take(more.cards); if (mode !== 'busy' && !held) { binder.repaint(); if (['desk', 'binder', 'room'].includes(mode)) idle(); } } if (more.sparks !== undefined) { sparks = more.sparks - unpoured(); jar.set(sparks); } },
    dispose() { dead = true; undo.forEach((f) => f()); tweens.clear(); renderer.setAnimationLoop(null); renderer.xr.getSession()?.end().catch(() => {}); level?.dispose(); xr.pads.forEach((p) => p.view.dispose()); S.close(); looks.clear(); scene.traverse((m) => { m.geometry?.dispose?.(); }); scene.environment?.dispose(); renderer.dispose(); },
    /** For tests: drive the clock by hand. */
    test: { set manual(v) { manual = v; was = clock0; }, async run(s) { for (let i = 0; i < s * 60; i++) { clock0 += 1000 / 60; frame(clock0, i % 60 !== 0); await 0; if (i % 6 === 0) await new Promise((r) => setTimeout(r)); } frame((clock0 += 16)); }, get mode() { return mode; }, get level() { return level; }, get held() { return held; }, get stand() { return stand; }, binder, pim, box, camera, xr, THREE, get foil() { return foil; }, get mat() { return mat; } },
  };
}
let clock0 = 0;
