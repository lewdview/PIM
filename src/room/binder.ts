// @ts-nocheck
// The binder. Gen 1 is a story week to a page; Gen 0 and Bombshells go nine days to a page. A tab on the side for each.
// Only the pages you can see are drawn: four sheets of paper stand in for every page in the book.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { std, blob, canvasTex } from './room';
import { TIERS, CW, CH, face, image } from './cards';

const W = 0.214, H = 0.296, PX = 4800, TW = Math.round(W * PX), TH = Math.round(H * PX), HEAD = 0.026, GAP = 0.0036, SEG = 22;
const pocket = (i) => { const c = i % 3, r = Math.floor(i / 3), mx = (W - 3 * CW - 2 * GAP) / 2; return { x: mx + c * (CW + GAP) + CW / 2, y: HEAD + r * (CH + GAP) + CH / 2 }; }; // from the page's top left
export const TABS = [['gen-1', 'GEN 1', '#ff7a00'], ['gen-0', 'GEN 0', '#1673ff'], ['bombshell', 'BOMBSHELL', '#ff2a86']];

/** book: { sections, owned(key) -> cards, rarest first, best(songId), all(), gold() } */
export function makeBinder(book) {
  const o = new THREE.Group(), body = new THREE.Group(), leather = std('#4a1690', 0.45, 0.1), brass = std('#c98a2c', 0.3, 0.9);
  const sh = blob(0.62, 0.46); sh.position.set(0, -0.01, 0.02); body.rotation.x = -Math.PI / 2 + 0.5; body.position.set(0, 0.086, -0.004); o.add(sh, body);
  const stand = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.012, 0.2, 3, 0.004), brass); stand.position.set(0, 0.062, -0.03); stand.rotation.x = 0.5; stand.castShadow = true; const lip = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.02, 0.012, 3, 0.004), brass); lip.position.set(0, 0.012, 0.138); o.add(stand, lip);
  for (const s of [-1, 1]) { const b = new THREE.Mesh(new RoundedBoxGeometry(W + 0.012, H + 0.014, 0.004, 3, 0.0018), leather); b.position.set(s * (W + 0.012) / 2, 0, -0.004); b.castShadow = true; body.add(b); }
  for (const y of [-0.09, 0, 0.09]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.0075, 0.0013, 8, 24).rotateX(Math.PI / 2), std('#dfe3ee', 0.2, 0.95)); r.position.set(0, y, 0.002); body.add(r); }

  // ---- What's printed
  let set = 'gen-1', spread = 0; const out = new Set();
  const pageAt = (n) => (n === 0 ? { cover: true } : book.sections[set][n - 1] ?? null), count = () => Math.ceil((book.sections[set].length + 1) / 2);
  const holo = (g, x, y, w, h) => { const k = g.createLinearGradient(x, y, x + w, y + h);[[0, 0], [0.42, 0], [0.47, 0.17], [0.52, 0.05], [0.58, 0.12], [0.63, 0], [1, 0]].forEach(([a, b]) => k.addColorStop(a, `rgba(255,255,255,${b})`)); g.fillStyle = k; g.fillRect(x, y, w, h); };
  function paintCover(s) {
    const g = s.ctx, mine = book.all().filter((c) => c.set === set), n = (r) => mine.filter((c) => c.rarity === r).length, [, label] = TABS.find((t) => t[0] === set);
    image('/data/record/pim-plate.webp').then((lg) => { if (s.page?.cover) { g.drawImage(lg, TW * 0.08, TH * 0.035, TW * 0.84, TW * 0.84 * lg.height / lg.width); s.tex.needsUpdate = true; } }, () => {});
    g.fillStyle = '#ffe11c'; g.textAlign = 'center'; g.font = '112px Anton'; g.fillText(label, TW / 2, TH * 0.475); g.fillStyle = '#fbf4e2'; g.font = '52px "Instrument Serif"'; g.fillText({ 'gen-1': '365 Days of Light and Dark, and beyond', 'gen-0': '365 Days of Light and Dark', bombshell: 'The variant covers' }[set], TW / 2, TH * 0.535, TW * 0.86);
    g.textAlign = 'left'; g.font = '48px "JetBrains Mono"';[['Songs', `${new Set(mine.map((c) => c.songId)).size} of 365`], ...TIERS.map((r) => [r[0].toUpperCase() + r.slice(1), String(n(r))]), ['Gold records', String(book.gold())]].forEach(([a, b], i) => { const y = TH * 0.61 + i * 70; g.fillStyle = ['#ffe11c', '#d8cfc0', '#00c8e8', '#39e614', '#ffb800', '#b98aff', '#ffb800'][i]; g.fillText(a, TW * 0.13, y); g.textAlign = 'right'; g.fillText(b, TW * 0.87, y); g.textAlign = 'left'; g.fillStyle = '#ffffff1c'; g.fillRect(TW * 0.13, y + 33, TW * 0.74, 2); });
  }
  function paintPocket(s, i, f) {
    const g = s.ctx, p = s.page.pockets[i], own = book.owned(p.key), q = pocket(i), w = CW * PX, h = CH * PX, X = q.x * PX - w / 2, Y = q.y * PX - h / 2; g.textBaseline = 'middle';
    g.fillStyle = '#0d0419'; g.beginPath(); g.roundRect(X - 5, Y - 5, w + 10, h + 10, 12); g.fill(); g.strokeStyle = '#6b4a99'; g.lineWidth = 2.5; g.stroke();
    if (f) { g.save(); g.beginPath(); g.roundRect(X, Y, w, h, 15); g.clip(); g.drawImage(f, X, Y, w, h); g.restore(); const b = book.best(own[0].songId);
      if (b) { g.fillStyle = b.acc >= 93 ? '#ffb800' : b.acc >= 80 ? '#dfe3ee' : '#fbf4e2'; g.beginPath(); g.roundRect(X + w - 128, Y + h - 62, 118, 50, 8); g.fill(); g.fillStyle = '#14041f'; g.textAlign = 'center'; g.font = '38px Anton'; g.fillText(`${b.acc.toFixed(0)}%`, X + w - 69, Y + h - 35); }
      if (own.length > 1) { g.fillStyle = '#14041f'; g.beginPath(); g.roundRect(X + 10, Y + h - 62, 74, 50, 8); g.fill(); g.fillStyle = '#fbf4e2'; g.textAlign = 'center'; g.font = '36px Anton'; g.fillText(`×${own.length}`, X + 47, Y + h - 35); }
    } else { g.textAlign = 'center'; g.fillStyle = own.length ? '#b99be0' : '#7d5bb0'; g.font = '92px Anton'; g.fillText(p.mark, X + w / 2, Y + h * 0.42); g.font = '40px "Instrument Serif"'; g.fillText(p.name, X + w / 2, Y + h * 0.62, w - 24); }
    holo(g, X, Y, w, h); g.fillStyle = '#ffffff14'; g.fillRect(X, Y, w, 4); g.textAlign = 'left';
  }
  function paint(s, page) {
    s.page = page; const run = (s.run = (s.run ?? 0) + 1), g = s.ctx; g.fillStyle = '#1a0b30'; g.fillRect(0, 0, TW, TH); g.textBaseline = 'middle'; s.tex.needsUpdate = true; if (!page) return Promise.resolve(); if (page.cover) { paintCover(s); return Promise.resolve(); }
    const got = page.pockets.filter((p) => book.owned(p.key).length).length; g.fillStyle = '#ffe11c'; g.font = '74px Anton'; g.textAlign = 'left'; g.fillText(page.label, 34, 68); const x = 34 + g.measureText(page.label).width + 24; g.fillStyle = '#fbf4e2'; g.font = 'italic 60px "Instrument Serif"'; g.fillText(page.title, x, 70, TW - x - 170); g.textAlign = 'right'; g.font = '700 40px "JetBrains Mono"'; g.fillText(`${got}/${page.pockets.length}`, TW - 34, 70); g.textAlign = 'left';
    page.pockets.forEach((_, i) => paintPocket(s, i));
    return Promise.all(page.pockets.map(async (p, i) => { const own = book.owned(p.key).filter((c) => !out.has(c.id)); if (!own.length) return; const f = await face(own[0]).catch(() => null); if (f && s.run === run) { paintPocket(s, i, f); s.tex.needsUpdate = true; } }));
  }

  // ---- The paper: a page lying on each cover, and one leaf that turns between them
  const slot = () => { const c = document.createElement('canvas'); c.width = TW; c.height = TH; const s = { ctx: c.getContext('2d'), tex: new THREE.CanvasTexture(c), page: null }; s.tex.colorSpace = THREE.SRGBColorSpace; s.tex.anisotropy = 8; return s; };
  const paperMat = (side, flip) => { const m = new THREE.MeshLambertMaterial({ side, color: '#c4c4c4', map: blank }); if (flip) { m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv.x=1.-vMapUv.x;'); }; m.customProgramCacheKey = () => 'flip'; } return m; };
  const blank = new THREE.Texture(), leafGeo = () => new THREE.PlaneGeometry(W, H, SEG, 1).translate(W / 2, 0, 0);
  const bend = (geo, angle, curl) => { const a = geo.attributes.position, b = Math.abs(curl) < 1e-3 ? 1e-3 : curl; for (let i = 0; i < a.count; i++) { const u = (i % (SEG + 1)) / SEG, a0 = angle - b / 2; a.setX(i, W * (Math.sin(a0 + b * u) - Math.sin(a0)) / b); a.setZ(i, W * (Math.cos(a0) - Math.cos(a0 + b * u)) / b); } a.needsUpdate = true; geo.computeVertexNormals(); };
  const page = (left) => { const m = new THREE.Mesh(leafGeo(), paperMat(THREE.FrontSide)); if (left) m.position.x = -W; m.position.z = -0.0012; m.receiveShadow = true; body.add(m); return m; };
  const show = (mesh, s) => { mesh.slot = s; mesh.material.map = s.tex; }, left = page(true), right = page(false), lg = leafGeo(), front = new THREE.Mesh(lg, paperMat(THREE.FrontSide)), backside = new THREE.Mesh(lg, paperMat(THREE.BackSide, true)), leaf = new THREE.Group(); leaf.add(front, backside); leaf.visible = false; front.frustumCulled = backside.frustumCulled = false; body.add(leaf);
  const spare = [slot(), slot()]; show(left, slot()); show(right, slot());
  let turning = null;
  const settle = () => { const t = turning; turning = null; leaf.visible = false; if (t.d > 0) { spare.push(left.slot, front.slot); show(left, backside.slot); } else { spare.push(right.slot, backside.slot); show(right, front.slot); } };
  /** Open the book at a spread, turning one leaf whichever way it is. */
  const open = (n) => { if (turning) settle(); if (n === spread || n < 0 || n >= count()) return false; const d = Math.sign(n - spread); spread = n; const a = spare.pop(), b = spare.pop();
    if (d > 0) { show(front, right.slot); show(backside, a); show(right, b); paint(a, pageAt(n * 2)); paint(b, pageAt(n * 2 + 1)); } else { show(backside, left.slot); show(front, a); show(left, b); paint(a, pageAt(n * 2 + 1)); paint(b, pageAt(n * 2)); }
    turning = { d, k: 0 }; leaf.visible = true; bend(lg, d > 0 ? 0 : Math.PI, 0); return true; };
  o.turn = (d) => open(spread + d);
  o.update = (dt) => { if (!turning) return; turning.k = Math.min(1, turning.k + dt * 1.9); const e = turning.k * turning.k * (3 - 2 * turning.k); bend(lg, (turning.d > 0 ? e : 1 - e) * Math.PI, Math.sin(Math.PI * e) * (turning.d > 0 ? 1.5 : -1.5)); if (turning.k === 1) settle(); };

  // ---- Tabs down the right edge
  o.tabs = TABS.map(([id, label, color], i) => { const m = new THREE.Mesh(new RoundedBoxGeometry(0.02, 0.07, 0.003, 3, 0.0012), std(color, 0.4)); m.position.set(W + 0.021, 0.095 - i * 0.078, -0.003); const t = new THREE.Mesh(new THREE.PlaneGeometry(0.066, 0.0145), new THREE.MeshBasicMaterial({ transparent: true, map: canvasTex(400, 88, (g) => { g.fillStyle = '#fff'; g.font = '60px Anton'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, 200, 48, 380); }) })); t.rotation.z = -Math.PI / 2; t.position.set(0.001, 0, 0.0018); m.add(t); m.section = id; body.add(m); return m; });
  const lift = () => o.tabs.forEach((t) => { t.position.z = t.section === set ? 0.001 : -0.003; });
  o.section = (id, n = 0) => { if (id === set) return open(n); if (turning) settle(); set = id; spread = Math.min(n, count() - 1); lift(); paint(left.slot, pageAt(spread * 2)); paint(right.slot, pageAt(spread * 2 + 1)); return true; };
  o.set = () => set;
  o.repaint = () => { if (turning) settle(); return Promise.all([paint(left.slot, pageAt(spread * 2)), paint(right.slot, pageAt(spread * 2 + 1))]); };

  // ---- Finding pockets
  /** Turn to a card's pocket. Null when the book has no pocket for it. */
  o.find = (card) => { const pi = book.sections[card.set].findIndex((p) => p.pockets.some((q) => q.key === card.key)); return pi < 0 ? null : { set: card.set, page: pi + 1, i: book.sections[card.set][pi].pockets.findIndex((q) => q.key === card.key) }; };
  o.goTo = (at) => o.section(at.set, Math.floor(at.page / 2));
  /** Take a card out of its pocket, or put it back. */
  o.out = (id, gone) => { if (gone) out.add(id); else out.delete(id); return o.repaint(); };
  o.isOut = (id) => out.has(id);
  o.place = (at) => { const q = pocket(at.i), p = new THREE.Vector3((at.page % 2 ? 0 : -W) + q.x, H / 2 - q.y, 0.006); body.updateWorldMatrix(true, false); return { p: body.localToWorld(p), q: body.getWorldQuaternion(new THREE.Quaternion()) }; };
  /** The pocket at a point in the room, and which half of the book that is. */
  o.at = (world) => { const p = body.worldToLocal(world.clone()), isLeft = p.x < 0, x = isLeft ? p.x + W : p.x, y = H / 2 - p.y, n = spread * 2 + (isLeft ? 0 : 1), pg = pageAt(n); let i = -1; for (let k = 0; k < 9; k++) { const q = pocket(k); if (Math.abs(x - q.x) < CW / 2 && Math.abs(y - q.y) < CH / 2) i = k; } return { set, page: n, i, left: isLeft, key: pg?.pockets?.[i]?.key }; };
  o.hit = new THREE.Mesh(new THREE.PlaneGeometry(W * 2 + 0.02, H + 0.01), new THREE.MeshBasicMaterial({ visible: false })); o.hit.position.z = 0.002; body.add(o.hit);
  lift(); return o;
}
