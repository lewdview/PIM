// @ts-nocheck
// The cards, at real size (63 x 88 mm). Gen 1 faces follow Gen1CardFront's layout; keep the two in step.
import * as THREE from 'three';
import { shortTitle } from './roomData';

export const CW = 0.063, CH = 0.088, CT = 0.0007;
export const TIERS = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];
const SYMBOL = { common: '#fff6dd', uncommon: '#00c8e8', rare: '#39e614', legendary: '#ffb800', mythic: '#a855f7' };
const PLAYS = { common: 'hear the first 15 seconds of this song.', uncommon: 'hear the first minute of this song.', rare: 'hear this whole song.', legendary: 'hear this whole song.', mythic: 'hear this whole song.' };
/** Seconds of a song a card plays by itself. 0 is all of it. */
export const LISTEN = { common: 15, uncommon: 60, rare: 0, legendary: 0, mythic: 0 };

// Same marker the rest of PIM uses: keeps this apart from a copy cached without permission to read it.
const readable = (url) => (/^https?:/.test(url) ? `${url}${url.includes('?') ? '&' : '?'}cors=1` : url);
const images = new Map();
export const image = (src) => {
  if (!images.has(src)) images.set(src, new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => no(Error('no ' + src)); i.src = readable(src); }));
  return images.get(src);
};
const loader = new THREE.TextureLoader();
export const tex = (src, wrap) => {
  const t = loader.load(readable(src));
  t.colorSpace = wrap ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 8;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};

// ---- Painting a face. `u` is a hundredth of the card's width.
const slant = (g, x, y, w, h, l, r) => { g.beginPath(); g.moveTo(x + (l > 0 ? l : 0), y); g.lineTo(x + w - (r > 0 ? r : 0), y); g.lineTo(x + w - (r < 0 ? -r : 0), y + h); g.lineTo(x + (l < 0 ? -l : 0), y + h); g.closePath(); };
function cover(g, img, x, y, w, h, py = 0.5) {
  const k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k;
  g.drawImage(img, (img.width - sw) / 2, (img.height - sh) * py, sw, sh, x, y, w, h);
}
function fit(g, text, w, font, size) { do { g.font = font(size); size -= 1; } while (g.measureText(text).width > w && size > 12); }
function wrap(g, text, x, y, w, lh, max = 9) {
  let line = '';
  for (const word of text.split(' ')) { if (line && g.measureText(line + word).width > w) { g.fillText(line.trim(), x, y); y += lh; line = ''; if (!--max) return y; } line += word + ' '; }
  g.fillText(line.trim(), x, y); return y + lh;
}
function tape(g, x, y, w, color) {
  const k = w / 32; g.save(); g.translate(x, y); g.scale(k, k);
  g.fillStyle = color; g.strokeStyle = '#14041f'; g.lineWidth = 2; g.beginPath(); g.roundRect(1, 1, 30, 20, 3); g.fill(); g.stroke();
  g.fillStyle = '#14041f'; g.beginPath(); g.roundRect(6, 6, 20, 8, 4); g.fill();
  g.fillStyle = color; for (const c of [10.5, 21.5]) { g.beginPath(); g.arc(c, 10, 2.4, 0, 7); g.fill(); } g.restore();
}
function mood(g, x, y, r, dark) {
  g.fillStyle = dark ? '#1b0638' : '#ff7a00'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  g.fillStyle = '#ffe14a'; g.beginPath(); g.arc(x, y, r * 0.58, 0, 7); g.fill();
  if (dark) { g.fillStyle = '#1b0638'; g.beginPath(); g.arc(x + r * 0.28, y - r * 0.18, r * 0.5, 0, 7); g.fill(); }
}
async function paintFace(copy) {
  const W = 750, H = 1050, u = W / 100, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.textBaseline = 'middle';
  if (copy.still) {
    g.drawImage(await image(copy.still), 0, 0, W, H);
    slant(g, 0, 128 * u, 70 * u, 9.5 * u, 0, 3 * u); g.fillStyle = '#ffe11c'; g.fill();
    g.fillStyle = '#14041f'; fit(g, copy.copyText, 60 * u, (s) => `${s}px Anton`, 6.4 * u); g.fillText(copy.copyText, 4 * u, 133 * u); return c;
  }
  const art = await image(copy.art).catch(() => image(copy.sleeve)), title = copy.title;
  if (copy.set !== 'gen-1') return paintGen0(c, g, u, copy, art);
  const edge = copy.topper || copy.rarity === 'rare' || copy.rarity === 'mythic';
  if (copy.topper) { const k = g.createLinearGradient(0, 0, W, H);[['0', '#8a5a10'], ['.22', '#ffe9a0'], ['.42', '#c98a1c'], ['.58', '#fff6cf'], ['.76', '#b87412'], ['1', '#ffdf7a']].forEach(([a, b]) => k.addColorStop(+a, b)); g.fillStyle = k; } else g.fillStyle = '#14041f';
  g.fillRect(0, 0, W, H);
  const fx = 4 * u, fy = 4 * u, fw = 92 * u, fh = 125.4 * u;
  g.save(); g.beginPath(); g.roundRect(fx, fy, fw, fh, 2.4 * u); g.clip();
  const k = g.createLinearGradient(fx, fy, fx + fw * 0.8, fy + fh);[[0, '#ff1b5e'], [0.24, '#ff7a00'], [0.52, '#7a1fc4'], [0.82, '#1673ff'], [1, '#08e4ff']].forEach(([a, b]) => k.addColorStop(a, b));
  g.fillStyle = k; g.fillRect(fx, fy, fw, fh);
  g.fillStyle = '#14041f55'; for (let y = fy; y < fy + fh; y += 2.2 * u) for (let x = fx; x < fx + fw; x += 2.2 * u) { g.beginPath(); g.arc(x + 1.1 * u, y + 1.1 * u, 0.7 * u, 0, 7); g.fill(); }
  const bar = (x, y, w, text, type, serif) => {
    slant(g, x, y, w, 9.8 * u, type ? 3 * u : 0, type ? 0 : 3 * u); g.save(); g.clip(); g.fillStyle = '#f6ead0'; g.fillRect(x, y, w, 9.8 * u);
    g.fillStyle = type ? '#1673ff' : '#ff1b5e'; g.fillRect(type ? x + w - 1.6 * u : x, y, 1.6 * u, 9.8 * u); g.restore();
    g.fillStyle = '#1f0a2c'; fit(g, text, w - 20 * u, (s) => serif ? `${s}px "Instrument Serif"` : `${s}px Anton`, (type ? 5.6 : 6.2) * u); g.fillText(text, x + (type ? 6 : 4) * u, y + 5.1 * u);
  };
  if (copy.rarity === 'legendary' && !copy.topper) {
    const piece = (copy.no - 1) % 10 + 1, col = (piece - 1) % 5, row = piece > 5 ? 1 : 0, sq = art.width / art.height < 1.3;
    const iw = art.width, ih = sq ? iw * 258 / 460 : Math.min(art.height, iw * 258 / 460), sy = (art.height - ih) / 2;
    g.drawImage(art, col * iw / 5, sy + row * ih / 2, iw / 5, ih / 2, fx, fy, fw, fh);
    slant(g, fx, fy + 3 * u, 44 * u, 9.8 * u, 0, 3 * u); g.fillStyle = '#ffc81c'; g.fill(); g.fillStyle = '#1f0a2c'; g.font = `${6.2 * u}px Anton`; g.fillText(`${piece} of 10`, fx + 4 * u, fy + 8.1 * u); tape(g, fx + 30 * u, fy + 5.2 * u, 8 * u, SYMBOL.legendary);
  } else {
    const ah = (edge ? 92 : copy.rarity === 'uncommon' ? 66 : 50) * u, top = edge ? fy : fy + 12 * u;
    if (!edge) { bar(fx + 1.2 * u, fy + 2.2 * u, 89.6 * u, title); mood(g, fx + 82 * u, fy + 7.1 * u, 3 * u, copy.dark); }
    cover(g, art, edge ? fx : fx + 3.4 * u, top, edge ? fw : 85.2 * u, ah, copy.rarity === 'uncommon' ? 0.12 : 0.5);
    const ty = edge ? top + ah - 6 * u : top + ah; bar(fx + 1.2 * u, ty, 89.6 * u, edge ? shortTitle(title) : 'Song, by TH3SCR1B3', true, !edge);
    tape(g, fx + 78 * u, ty + 2.2 * u, 8 * u, SYMBOL[copy.rarity]);
    const bx = fx + 3.4 * u, by = ty + 9.8 * u; g.fillStyle = '#fbf4e2'; g.fillRect(bx, by, 85.2 * u, fy + fh - 2.8 * u - by);
    g.fillStyle = '#1f0a2c'; g.font = `${5.4 * u}px "Instrument Serif"`;
    let y = wrap(g, 'Play: ' + (PLAYS[copy.topper ? 'rare' : copy.rarity]), bx + 3.6 * u, by + 6 * u, 77 * u, 6.2 * u);
    const line = copy.line;
    if (line) { g.fillStyle = '#1f0a2c55'; g.fillRect(bx + 3.6 * u, y - 2 * u, 78 * u, 2); g.fillStyle = '#1f0a2c'; g.font = `italic ${5.4 * u}px "Instrument Serif"`; wrap(g, line, bx + 3.6 * u, y + 2.6 * u, edge ? 58 * u : 77 * u, 6.2 * u); }
    if (copy.corner) { slant(g, fx + 64 * u, fy + fh - 8 * u, 27 * u, 9 * u, 2.4 * u, 2.4 * u); g.fillStyle = '#ffe11c'; g.fill(); g.fillStyle = '#14041f'; g.font = `${5.6 * u}px Anton`; g.textAlign = 'center'; g.fillText(copy.corner, fx + 77.5 * u, fy + fh - 3.4 * u); g.textAlign = 'left'; }
  }
  g.restore();
  g.fillStyle = copy.topper ? '#14041f' : '#fbf4e2'; g.font = `700 ${3.2 * u}px "JetBrains Mono"`;
  g.fillText(copy.loan ? 'ON LOAN TODAY' : `${copy.topper ? 'BOX TOPPER' : copy.rarity[0].toUpperCase()} ${copy.no ? String(copy.no).padStart(String(copy.run).length, '0') : '?'}/${copy.run}`, 6.4 * u, 132.4 * u); g.fillText(copy.foot, 6.4 * u, 136.6 * u);
  g.textAlign = 'right'; g.fillText(copy.rarity === 'legendary' && !copy.topper ? title : 'th3scr1b3.art', 93.6 * u, 136.6 * u); g.textAlign = 'left';
  return c;
}

/** Gen 0 and Bombshells: the cover on black, framed in the rarity's colour. */
function paintGen0(c, g, u, copy, art) {
  const W = c.width, H = c.height, tint = SYMBOL[copy.rarity], shell = copy.set === 'bombshell';
  g.fillStyle = '#08060c'; g.fillRect(0, 0, W, H);
  g.save(); g.beginPath(); g.roundRect(4 * u, 4 * u, 92 * u, 132 * u, 2.6 * u); g.clip();
  if (shell || art.height > art.width * 1.2) cover(g, art, 4 * u, 4 * u, 92 * u, 132 * u, 0.2); else { g.filter = 'blur(26px) brightness(.5)'; cover(g, art, -6 * u, -6 * u, 112 * u, 152 * u); g.filter = 'none'; cover(g, art, 4 * u, 15 * u, 92 * u, 92 * u); }
  const k = g.createLinearGradient(0, 96 * u, 0, 136 * u); k.addColorStop(0, '#08060c00'); k.addColorStop(0.45, '#08060ce0'); k.addColorStop(1, '#08060c'); g.fillStyle = k; g.fillRect(0, 90 * u, W, 50 * u);
  g.fillStyle = '#fff'; fit(g, shortTitle(copy.title), 82 * u, (s) => `${s}px Anton`, 9 * u); g.fillText(shortTitle(copy.title), 9 * u, 118 * u);
  g.fillStyle = tint; g.font = `700 ${3.6 * u}px "JetBrains Mono"`; g.fillText(copy.rarity.toUpperCase(), 9 * u, 126 * u); g.fillStyle = '#ffffffb0'; g.fillText(copy.loan ? 'ON LOAN TODAY' : Number.isFinite(copy.run) ? `${copy.no || '?'}/${copy.run}` : `No. ${copy.no || '?'}`, 9 * u, 131 * u); g.textAlign = 'right'; g.fillText(copy.foot, 91 * u, 131 * u); g.textAlign = 'left';
  g.restore(); g.strokeStyle = tint; g.lineWidth = 0.9 * u; g.beginPath(); g.roundRect(4 * u, 4 * u, 92 * u, 132 * u, 2.6 * u); g.stroke();
  tape(g, 82 * u, 8 * u, 10 * u, tint); return c;
}

// Painted faces are big, so only the last few dozen are kept.
const faces = new Map(), KEEP = 48;
export const face = (copy) => {
  const key = [copy.cardId, copy.rarity, copy.no, copy.id === 'loan'].join();
  const hit = faces.get(key) ?? paintFace(copy); faces.delete(key); faces.set(key, hit); hit.catch(() => faces.delete(key));
  if (faces.size > KEEP) faces.delete(faces.keys().next().value);
  return hit;
};

// ---- The card itself. One cheap shader: light from above, and a foil that moves with your head and your hand.
const CARD_VS = `varying vec2 vUv;varying vec3 vN,vP;void main(){vUv=uv;vN=normalize(normalMatrix*normal);vec4 p=modelViewMatrix*vec4(position,1.);vP=p.xyz;gl_Position=projectionMatrix*p;}`;
const CARD_FS = `uniform sampler2D map;uniform float foil,lit;uniform vec3 flash;varying vec2 vUv;varying vec3 vN,vP;
vec3 hue(float h){return .5+.5*cos(6.2832*(h+vec3(0.,.33,.67)));}
void main(){vec3 c=texture2D(map,vUv).rgb,n=normalize(vN),v=normalize(-vP),r=reflect(-v,n);
 float d=.72+.36*max(dot(n,normalize(vec3(.15,.75,.65))),0.);c*=d*lit;
 float s=vUv.x*.9+vUv.y*.55+r.x*1.7+r.y*1.3,l=dot(c,vec3(.3,.59,.11));
 if(foil>1.5){float band=pow(.5+.5*sin(s*6.2832*1.3),6.);vec3 rb=hue(s*1.2+l*.4);
  if(foil<2.5)c+=rb*band*.2*(.35+l);
  else if(foil<3.5){c+=vec3(1.,.72,.2)*band*.34*(.3+l);c+=vec3(1.,.9,.6)*pow(max(r.y*.8+r.z*.4,0.),20.)*.2;}
  else{float g=.5+.5*sin((vUv.x*1.4-vUv.y)*46.+r.x*30.);c=mix(c,c*(.55+rb*1.1),.55);c+=rb*(band*.42+g*.07)*(.35+l);}}
 c+=vec3(1.)*pow(max(dot(r,normalize(vec3(-.25,.55,.8))),0.),60.)*.28;
 gl_FragColor=vec4(c+flash,1.);
 #include <colorspace_fragment>
}`;
const shape = (() => { const s = new THREE.Shape(), w = CW / 2, h = CH / 2, r = 0.0031; s.moveTo(-w + r, -h); s.lineTo(w - r, -h); s.absarc(w - r, -h + r, r, -Math.PI / 2, 0); s.lineTo(w, h - r); s.absarc(w - r, h - r, r, 0, Math.PI / 2); s.lineTo(-w + r, h); s.absarc(-w + r, h - r, r, Math.PI / 2, Math.PI); s.lineTo(-w, -h + r); s.absarc(-w + r, -h + r, r, Math.PI, Math.PI * 1.5); return s; })();
const flatGeo = new THREE.ShapeGeometry(shape, 6);
{ const p = flatGeo.attributes.position, u = flatGeo.attributes.uv; for (let i = 0; i < p.count; i++) u.setXY(i, p.getX(i) / CW + 0.5, p.getY(i) / CH + 0.5); }
const edgeGeo = new THREE.ExtrudeGeometry(shape, { depth: CT, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -CT / 2);
const stock = new THREE.MeshBasicMaterial({ color: '#cdc3b4' });
const cardMat = (map, foil = 0) => new THREE.ShaderMaterial({ vertexShader: CARD_VS, fragmentShader: CARD_FS, uniforms: { map: { value: map }, foil: { value: foil }, lit: { value: 1 }, flash: { value: new THREE.Color(0) } } });
/** Gen 1 has its printed back. Everything older gets the corrected plate on black. */
const backs = {};
const backFor = (set) => (backs[set] ??= cardMat(set === 'gen-1' ? tex('/data/logos/gen1_back_bombshell.jpg') : plateBack()));
function plateBack() {
  const c = document.createElement('canvas'); c.width = 630; c.height = 880; const g = c.getContext('2d'), t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  g.fillStyle = '#14041f'; g.fillRect(0, 0, 630, 880); g.strokeStyle = '#e0a02c'; g.lineWidth = 7; g.beginPath(); g.roundRect(26, 26, 578, 828, 18); g.stroke();
  image('/data/record/pim-plate.webp').then((i) => { g.drawImage(i, 45, 262, 540, 540 * i.height / i.width); t.needsUpdate = true; }, () => {}); return t;
}

/** A grading-style sticker on the back: your best run on this song travels with the card. */
function sticker(best) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#ffe11c'; g.beginPath(); g.roundRect(0, 0, 512, 128, 14); g.fill(); g.fillStyle = '#14041f'; g.textBaseline = 'middle';
  g.font = '76px Anton'; g.fillText(`${best.acc.toFixed(1)}%`, 22, 68); g.font = '700 27px "JetBrains Mono"'; g.fillText(best.score.toLocaleString('en-US'), 262, 44); g.fillText(`${best.combo} in a row`, 262, 86);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export async function makeCard(copy, best) {
  const map = new THREE.CanvasTexture(await face(copy)); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const o = new THREE.Group(), front = new THREE.Mesh(flatGeo, cardMat(map, TIERS.indexOf(copy.topper ? 'legendary' : copy.rarity)));
  front.position.z = CT / 2 + 0.00005;
  const bk = new THREE.Mesh(flatGeo, backFor(copy.set)); bk.rotation.y = Math.PI; bk.position.z = -CT / 2 - 0.00005;
  const edge = new THREE.Mesh(edgeGeo, stock); edge.castShadow = true;
  o.add(edge, front, bk); o.copy_ = copy; o.front = front;
  o.score = (b) => { if (o.tag) { o.remove(o.tag); o.tag.material.map.dispose(); o.tag.material.dispose(); o.tag = null; } if (!b) return; o.tag = new THREE.Mesh(new THREE.PlaneGeometry(0.046, 0.0115), new THREE.MeshBasicMaterial({ map: sticker(b) })); o.tag.rotation.y = Math.PI; o.tag.position.set(0, -0.0235, -CT / 2 - 0.0002); o.add(o.tag); };
  o.score(best); o.dispose = () => { o.removeFromParent(); map.dispose(); front.material.dispose(); o.score(null); };
  return o;
}
