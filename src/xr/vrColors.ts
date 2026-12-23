// ═══════════════════════════════════════════════════════════════
//  PIM VR — the level's look, read from its cover
//  Every colour in a level comes from the pixels of the cover being
//  played, and so does the art on the notes. The shared extractPalette
//  can't do this for covers on another host: it invents a palette from
//  the URL instead of reading the picture.
//
//  Covers are photos of a sleeve with a record beside it. Only the
//  painting counts: not the table it lies on, not the title lettering
//  across the top, and not the name banner along the bottom.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';

export interface LevelLook {
  /** Left, middle, right. Ordered as they sit across the painting. */
  lanes: [string, string, string];
  /** Rails, HUD and highlights: the cover's strongest colour. */
  accent: string;
  /** The cover's lightest tone: text, strike marks, anything that has to read. */
  light: string;
  /** Near-black with the cover's own tint. */
  background: string;
  /** The sleeve, cropped square. Null when the image couldn't be read. */
  sleeve: HTMLCanvasElement | null;
}

/** Part of the sleeve that is painting: below the title, above the banner. In sleeve fractions. */
export const PAINTING = { x: 0.08, y: 0.2, w: 0.84, h: 0.56 };

const SLEEVE_PX = 512;

/** Where the sleeve sits in a cover photo. Square images are the sleeve already. */
function sleeveRect(w: number, h: number): { x: number; y: number; s: number } {
  if (w / h < 1.2) { const s = Math.min(w, h); return { x: (w - s) / 2, y: (h - s) / 2, s }; }
  const s = Math.min(h * 0.92, w * 0.5);
  return { x: w * 0.405 - s / 2, y: (h - s) / 2, s };
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    // Same marker the rest of PIM uses: keeps this apart from a copy cached without permission to read it.
    img.src = /^https?:/.test(url) ? `${url}${url.includes('?') ? '&' : '?'}cors=1` : url;
    setTimeout(() => resolve(null), 15000);
  });
}

// ── Colour clustering, in OKLab so distances match what the eye sees ───────

interface Swatch { L: number; a: number; b: number; share: number; x: number; chroma: number; hue: number; }

function toLab(r: number, g: number, b: number): [number, number, number] {
  const f = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const R = f(r), G = f(g), B = f(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459939 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** OKLCh to a displayable colour, easing chroma down until it fits in sRGB. */
function fromLch(L: number, C: number, h: number): string {
  for (let c = C; ; c -= 0.005) {
    const a = Math.cos(h) * Math.max(0, c), b = Math.sin(h) * Math.max(0, c);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c <= 0 || rgb.every((v) => v > -0.002 && v < 1.002)) {
      return `#${new THREE.Color(...(rgb.map((v) => Math.min(1, Math.max(0, v))) as [number, number, number])).getHexString(THREE.SRGBColorSpace)}`;
    }
  }
}

function cluster(px: Uint8ClampedArray, w: number, k = 10): Swatch[] {
  const pts: [number, number, number, number][] = [];
  for (let i = 0; i < px.length; i += 4) {
    const [L, a, b] = toLab(px[i], px[i + 1], px[i + 2]);
    pts.push([L, a, b, ((i / 4) % w) / w]);
  }
  // Start from points far apart from each other, so a small vivid detail gets its own cluster.
  const cen: number[][] = [pts[Math.floor(pts.length / 2)].slice(0, 3)];
  const near = new Float32Array(pts.length).fill(Infinity);
  const dist = (p: number[], c: number[]) => ((p[0] - c[0]) * 0.7) ** 2 + (p[1] - c[1]) ** 2 * 3 + (p[2] - c[2]) ** 2 * 3;
  while (cen.length < k) {
    let far = 0;
    pts.forEach((p, i) => { near[i] = Math.min(near[i], dist(p, cen[cen.length - 1])); if (near[i] > near[far]) far = i; });
    cen.push(pts[far].slice(0, 3));
  }
  let sums: number[][] = [];
  for (let it = 0; it < 12; it++) {
    sums = cen.map(() => [0, 0, 0, 0, 0]);
    for (const p of pts) {
      let bi = 0, bd = Infinity;
      for (let c = 0; c < k; c++) { const d = dist(p, cen[c]); if (d < bd) { bd = d; bi = c; } }
      const s = sums[bi];
      s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3] += p[3]; s[4]++;
    }
    sums.forEach((s, c) => { if (s[4]) cen[c] = [s[0] / s[4], s[1] / s[4], s[2] / s[4]]; });
  }
  return sums.map((s, c) => ({
    L: cen[c][0], a: cen[c][1], b: cen[c][2], share: s[4] / pts.length, x: s[4] ? s[3] / s[4] : 0.5,
    chroma: Math.hypot(cen[c][1], cen[c][2]), hue: Math.atan2(cen[c][2], cen[c][1]),
  })).filter((s) => s.share > 0.008);
}

const hueGap = (a: number, b: number) => { const d = Math.abs(a - b) % (Math.PI * 2); return Math.min(d, Math.PI * 2 - d); };

/** A cover colour as light: same hue, lifted enough to glow on black, never made more colourful than the art earns. */
const asLight = (s: Swatch, L?: number) => fromLch(L ?? Math.min(0.82, Math.max(0.64, s.L + 0.08)), s.chroma < 0.03 ? s.chroma : Math.min(0.24, s.chroma * 1.3 + 0.02), s.hue);

export function paletteFromPixels(px: Uint8ClampedArray, w: number): Omit<LevelLook, 'sleeve'> {
  const all = cluster(px, w);
  const score = (s: Swatch) => s.chroma * Math.pow(s.share, 0.4) * (s.L < 0.22 ? 0.4 : 1);
  const ranked = [...all].sort((p, q) => score(q) - score(p));
  const lead = ranked[0];

  // Three lanes: the strongest colours that are clearly different from each other.
  const picks: Swatch[] = [];
  for (const gap of [0.6, 0.35]) {
    for (const s of ranked) {
      if (picks.length === 3) break;
      if (s.chroma < Math.max(0.035, lead.chroma * 0.28)) continue;
      if (!picks.includes(s) && picks.every((p) => hueGap(p.hue, s.hue) > gap)) picks.push(s);
    }
  }
  let lanes: { x: number; hex: string }[] = picks.map((s) => ({ x: s.x, hex: asLight(s) }));
  // A cover with fewer colours keeps to them: the spare lanes are lighter and
  // deeper takes on what is there, never a hue the art doesn't have.
  const base = picks[0] ?? lead;
  for (const L of [0.86, 0.56]) if (lanes.length < 3) lanes.push({ x: L > 0.7 ? 1 : 0, hex: asLight(base, L) });
  lanes = lanes.sort((p, q) => p.x - q.x);

  const lightest = all.reduce((m, s) => (s.L * Math.pow(s.share, 0.12) > m.L * Math.pow(m.share, 0.12) ? s : m));
  const darkest = all.reduce((m, s) => (s.L < m.L ? s : m));
  const tint = darkest.chroma > 0.015 ? darkest : lead;
  return {
    lanes: lanes.map((l) => l.hex) as [string, string, string],
    accent: asLight(lead, Math.max(0.7, Math.min(0.82, lead.L + 0.12))),
    light: fromLch(Math.max(0.93, lightest.L), Math.min(0.05, lightest.chroma), lightest.hue),
    background: fromLch(0.12, Math.min(0.035, tint.chroma * 0.6), tint.hue),
  };
}

/** Read the first of these covers that loads. If none does the level goes neutral rather than making colours up. */
export async function readCover(...urls: (string | null | undefined)[]): Promise<LevelLook> {
  const neutral: LevelLook = { lanes: ['#b9b9b9', '#e2e2e2', '#8f8f8f'], accent: '#d8d8d8', light: '#ffffff', background: '#060606', sleeve: null };
  let img: HTMLImageElement | null = null;
  for (const url of new Set(urls)) if (url && !img) img = await loadImage(url);
  if (!img) return neutral;
  try {
    const r = sleeveRect(img.naturalWidth, img.naturalHeight);
    const sleeve = document.createElement('canvas');
    sleeve.width = sleeve.height = SLEEVE_PX;
    sleeve.getContext('2d')!.drawImage(img, r.x, r.y, r.s, r.s, 0, 0, SLEEVE_PX, SLEEVE_PX);
    const small = document.createElement('canvas');
    small.width = 90;
    small.height = 60;
    const ctx = small.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(sleeve, PAINTING.x * SLEEVE_PX, PAINTING.y * SLEEVE_PX, PAINTING.w * SLEEVE_PX, PAINTING.h * SLEEVE_PX, 0, 0, 90, 60);
    return { ...paletteFromPixels(ctx.getImageData(0, 0, 90, 60).data, 90), sleeve };
  } catch {
    return neutral;
  }
}

/**
 * Make sure the three lanes can be told apart at a glance. A cover with one
 * strong colour gives three shades of it, which blur together in a headset:
 * when any two lanes are too close, the most colourful lane keeps its hue and
 * the others turn 80° either side of it, at full neon. Lanes that already
 * differ keep the art's colours and are only lifted to glow.
 */
export function distinctLanes(hexes: readonly string[]): [string, string, string] {
  const lch = hexes.map((h) => {
    const n = parseInt(h.replace('#', ''), 16);
    const [L, a, b] = toLab((n >> 16) & 255, (n >> 8) & 255, n & 255);
    return { L, a, b, C: Math.hypot(a, b), h: Math.atan2(b, a) };
  });
  const apart = (i: number, j: number) => {
    const p = lch[i], q = lch[j];
    const dE = Math.hypot((p.L - q.L) * 0.6, p.a - q.a, p.b - q.b); // lightness counts for less on black
    return dE > 0.11 && (Math.min(p.C, q.C) < 0.05 || hueGap(p.h, q.h) > 0.6);
  };
  const ok = apart(0, 1) && apart(1, 2) && apart(0, 2) && lch.every((c) => c.C > 0.06);
  if (ok) return lch.map((c) => fromLch(Math.max(0.74, c.L), Math.max(0.12, c.C), c.h)) as [string, string, string];
  let k = 0;
  lch.forEach((c, i) => { if (c.C > lch[k].C) k = i; });
  const base = lch[k];
  const C = Math.max(0.17, Math.min(0.24, base.C * 1.2));
  return [0, 1, 2].map((i) => fromLch(0.78, C, base.h + (i - k) * 80 * (Math.PI / 180))) as [string, string, string];
}

