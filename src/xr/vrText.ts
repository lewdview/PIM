// ═══════════════════════════════════════════════════════════════
//  PIM VR — text and icon panels
//  DOM can't be drawn inside an immersive session, so the HUD,
//  Poetic Lines and judgment call-outs are canvases uploaded as
//  textures onto planes in the scene. Each panel only redraws when
//  its content changes.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';
import type { TimedLine } from '../pages/GamePlay/trackLyrics';
import type { Judgment } from './vrEngine';

export interface CanvasPanel {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  commit(): void;
  dispose(): void;
}

/** A plane of `widthM` metres backed by a canvas at `pxPerM` resolution. */
export function makeCanvasPanel(widthM: number, heightM: number, pxPerM = 512): CanvasPanel {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(widthM * pxPerM);
  canvas.height = Math.round(heightM * pxPerM);
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(widthM, heightM), material);
  return {
    mesh, canvas, ctx, texture,
    commit() { texture.needsUpdate = true; },
    dispose() { texture.dispose(); material.dispose(); mesh.geometry.dispose(); },
  };
}

const HUD_FONT = '"Anton", "Impact", "Arial Narrow", sans-serif';
const MONO_FONT = '"JetBrains Mono", "Consolas", monospace';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function glassBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, accent: string) {
  ctx.clearRect(0, 0, w, h);
  roundRect(ctx, 6, 6, w - 12, h - 12, 28);
  ctx.fillStyle = 'rgba(6, 6, 12, 0.72)';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = accent;
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.shadowBlur = 0;
}

// ── HUD: score / combo / accuracy / progress ───────────────────────────────

export interface HudState {
  title: string;
  score: number;
  combo: number;
  accuracy: number;
  progress: number;
  accent: string;
  status?: string;
  /** Signal Lost: strikes so far, the heal gauge (0 to 1) and rewinds left. */
  strikes?: number;
  maxStrikes?: number;
  heal?: number;
  rewindsLeft?: number;
}

export function drawHud(p: CanvasPanel, s: HudState) {
  const { ctx, canvas } = p;
  const W = canvas.width, H = canvas.height;
  glassBackdrop(ctx, W, H, s.accent);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = `600 ${Math.round(H * 0.075)}px ${MONO_FONT}`;
  ctx.fillText(s.title.toUpperCase().slice(0, s.maxStrikes ? 20 : 28), W * 0.07, H * 0.16);

  ctx.fillStyle = '#ffffff';
  ctx.font = `${Math.round(H * 0.24)}px ${HUD_FONT}`;
  ctx.fillText(s.score.toLocaleString('en-US'), W * 0.07, H * 0.44);

  ctx.font = `${Math.round(H * 0.15)}px ${HUD_FONT}`;
  ctx.fillStyle = s.combo >= 10 ? s.accent : 'rgba(255,255,255,0.8)';
  ctx.fillText(`${s.combo}× COMBO`, W * 0.07, H * 0.65);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText(`${s.accuracy.toFixed(1)}%`, W * 0.93, H * 0.65);
  ctx.textAlign = 'left';

  // Progress rail
  const bx = W * 0.07, by = H * 0.76, bw = W * 0.86, bh = H * 0.045;
  roundRect(ctx, bx, by, bw, bh, bh / 2);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fill();
  roundRect(ctx, bx, by, Math.max(bh, bw * Math.min(1, Math.max(0, s.progress))), bh, bh / 2);
  ctx.fillStyle = s.accent;
  ctx.fill();

  // Strikes: one pip each, red once taken. Heal gauge under them, rewinds left beside.
  if (s.maxStrikes) {
    const r = H * 0.038, gap = r * 2.9, right = W * 0.93;
    for (let i = 0; i < s.maxStrikes; i++) {
      const cx = right - r - (s.maxStrikes - 1 - i) * gap;
      ctx.beginPath();
      ctx.arc(cx, H * 0.12, r, 0, Math.PI * 2);
      ctx.fillStyle = i < (s.strikes ?? 0) ? '#ff3355' : 'rgba(255,255,255,0.14)';
      ctx.fill();
    }
    const hw = gap * (s.maxStrikes - 1) + r * 2, hx = right - hw, hy = H * 0.19, hh = H * 0.03;
    roundRect(ctx, hx, hy, hw, hh, hh / 2);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fill();
    if ((s.heal ?? 0) > 0.01) {
      roundRect(ctx, hx, hy, Math.max(hh, hw * Math.min(1, s.heal ?? 0)), hh, hh / 2);
      ctx.fillStyle = '#39ff14';
      ctx.fill();
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = `600 ${Math.round(H * 0.06)}px ${MONO_FONT}`;
    ctx.fillText(`⟲${s.rewindsLeft ?? 0}`, hx - W * 0.02, H * 0.21);
    ctx.textAlign = 'left';
  }

  if (s.status) {
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = `500 ${Math.round(H * 0.065)}px ${MONO_FONT}`;
    ctx.fillText(s.status, bx, H * 0.92);
  }
  p.commit();
}

// ── Poetic Lines: the current lyric line, sung words lit ───────────────────

export function drawLyricLine(
  p: CanvasPanel,
  line: TimedLine | null,
  t: number,
  colors: { sung: string; current: string; upcoming: string },
  fallbackText?: string,
) {
  const { ctx, canvas } = p;
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  if (!line || line.words.length === 0) {
    if (fallbackText) {
      ctx.textAlign = 'center';
      let size = Math.round(H * 0.42);
      ctx.font = `${size}px ${HUD_FONT}`;
      const over = ctx.measureText(fallbackText).width / (W * 0.94);
      if (over > 1) {
        size = Math.floor(size / over);
        ctx.font = `${size}px ${HUD_FONT}`;
      }
      ctx.fillStyle = colors.current;
      ctx.shadowColor = colors.current;
      ctx.shadowBlur = 24;
      ctx.fillText(fallbackText, W / 2, H / 2);
      ctx.shadowBlur = 0;
    }
    p.commit();
    return;
  }

  const family = line.font ? `${line.font}, ${HUD_FONT}` : HUD_FONT;
  // Fit the line to the panel: shrink until it fits, wrap to two rows if needed.
  let size = Math.round(H * 0.36);
  const space = () => size * 0.28;
  const widthOf = () => {
    ctx.font = `600 ${size}px ${family}`;
    return line.words.reduce((w, wd) => w + ctx.measureText(wd.text).width, 0) + space() * (line.words.length - 1);
  };
  let total = widthOf();
  while (total > W * 0.94 && size > H * 0.2) { size -= 4; total = widthOf(); }

  const rows: (typeof line.words)[] = [];
  const rowWidth = (row: (typeof line.words)) => row.reduce((w, wd) => w + ctx.measureText(wd.text).width, 0) + space() * (row.length - 1);
  const count = total <= W * 0.94 ? 1 : total <= W * 1.8 ? 2 : 3;
  if (count === 3) { size = Math.min(size, Math.round(H * 0.25)); total = widthOf(); }
  // Break where the running width passes each share of the line.
  let run = 0;
  for (const wd of line.words) {
    const w = ctx.measureText(wd.text).width + space();
    const r = Math.min(count - 1, Math.floor(((run + w / 2) / total) * count));
    (rows[r] ??= []).push(wd);
    run += w;
  }
  for (let r = rows.length - 1; r >= 0; r--) if (!rows[r]) rows.splice(r, 1);
  const widest = () => { ctx.font = `600 ${size}px ${family}`; return Math.max(...rows.map(rowWidth)); };
  while (widest() > W * 0.94 && size > 18) size -= 2;

  // A soft dark plate: the world goes by behind the words and some of it is bright.
  ctx.font = `600 ${size}px ${family}`;
  const plateW = Math.min(W - 8, Math.max(...rows.map(rowWidth)) + size * 1.4);
  const plateH = rows.length > 1 ? H * 0.92 : size * 1.7;
  ctx.fillStyle = 'rgba(4, 4, 9, 0.66)';
  ctx.shadowColor = 'rgba(4, 4, 9, 0.9)';
  ctx.shadowBlur = 16;
  roundRect(ctx, (W - plateW) / 2, (H - plateH) / 2, plateW, plateH, Math.min(plateH / 2, size * 0.6));
  ctx.fill();
  ctx.shadowBlur = 0;

  rows.forEach((row, ri) => {
    const rowW = rowWidth(row);
    let x = (W - rowW) / 2;
    const y = rows.length === 1 ? H / 2 : rows.length === 2 ? H * (0.3 + ri * 0.42) : H * (0.21 + ri * 0.29);
    for (const wd of row) {
      const isCurrent = t >= wd.start && t < wd.end;
      const isSung = t >= wd.end;
      ctx.fillStyle = isCurrent ? colors.current : isSung ? colors.sung : colors.upcoming;
      if (isCurrent) { ctx.shadowColor = colors.current; ctx.shadowBlur = 28; }
      ctx.fillText(wd.text, x, y);
      ctx.shadowBlur = 0;
      x += ctx.measureText(wd.text).width + space();
    }
  });
  p.commit();
}

// ── Results card ───────────────────────────────────────────────────────────

export interface ResultsState {
  colors: Record<Judgment, string>;
  title: string;
  score: number;
  accuracy: number;
  maxCombo: number;
  perfectPlus: number;
  perfects: number;
  goods: number;
  misses: number;
  best: number;
  isNewBest: boolean;
  accent: string;
  footer: string;
}

export function drawResults(p: CanvasPanel, r: ResultsState) {
  const { ctx, canvas } = p;
  const W = canvas.width, H = canvas.height;
  glassBackdrop(ctx, W, H, r.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = `600 ${Math.round(H * 0.05)}px ${MONO_FONT}`;
  ctx.fillText('TRANSMISSION COMPLETE', W / 2, H * 0.11);

  ctx.fillStyle = '#fff';
  ctx.font = `${Math.round(H * 0.085)}px ${HUD_FONT}`;
  ctx.fillText(r.title.toUpperCase().slice(0, 30), W / 2, H * 0.22);

  ctx.fillStyle = r.accent;
  ctx.shadowColor = r.accent;
  ctx.shadowBlur = 24;
  ctx.font = `${Math.round(H * 0.17)}px ${HUD_FONT}`;
  ctx.fillText(`${r.accuracy.toFixed(2)}%`, W / 2, H * 0.42);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#fff';
  ctx.font = `${Math.round(H * 0.08)}px ${HUD_FONT}`;
  ctx.fillText(`${r.score.toLocaleString('en-US')}  ·  ${r.maxCombo}× MAX`, W / 2, H * 0.54);

  const cols: [string, number, string][] = [
    ['PERFECT+', r.perfectPlus, r.colors['PERFECT+']],
    ['PERFECT', r.perfects, r.colors.PERFECT],
    ['GOOD', r.goods, r.colors.GOOD],
    ['MISS', r.misses, r.colors.MISS],
  ];
  cols.forEach(([label, n, c], i) => {
    const x = W * (0.16 + i * 0.227);
    ctx.fillStyle = c;
    ctx.font = `${Math.round(H * 0.075)}px ${HUD_FONT}`;
    ctx.fillText(String(n), x, H * 0.68);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = `600 ${Math.round(H * 0.035)}px ${MONO_FONT}`;
    ctx.fillText(label, x, H * 0.74);
  });

  ctx.fillStyle = r.isNewBest ? r.accent : 'rgba(255,255,255,0.6)';
  ctx.font = `600 ${Math.round(H * 0.045)}px ${MONO_FONT}`;
  ctx.fillText(r.isNewBest ? 'NEW VR BEST' : `VR BEST ${r.best.toLocaleString('en-US')}`, W / 2, H * 0.83);

  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = `500 ${Math.round(H * 0.04)}px ${MONO_FONT}`;
  const foot = r.footer.split('\n');
  foot.forEach((text, i) => ctx.fillText(text, W / 2, H * (foot.length > 1 ? 0.895 + i * 0.058 : 0.93), W * 0.94));
  p.commit();
}

// ── Judgment call-outs and swipe chevrons (prerendered once) ───────────────

/** Judgment colours for a level, from its cover: lightest for the best, fading to a dim one for a miss. */
export function judgmentColors(c: { light: string; accent: string; lanes: string[] }): Record<Judgment, string> {
  return { 'PERFECT+': c.light, PERFECT: c.accent, GOOD: c.lanes[1], MISS: 'rgba(255,255,255,0.5)' };
}

export function makeJudgmentTexture(j: Judgment, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `96px ${HUD_FONT}`;
  ctx.shadowColor = color;
  ctx.shadowBlur = 22;
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.strokeText(j, 256, 66);
  ctx.fillStyle = color;
  ctx.fillText(j, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** An upward chevron; rotate the plane to point it any of the 8 ways. */
export function makeChevronTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d')!;
  const draw = (y: number, alpha: number) => {
    ctx.beginPath();
    ctx.moveTo(48, y + 70);
    ctx.lineTo(128, y);
    ctx.lineTo(208, y + 70);
    ctx.lineWidth = 34;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 16;
    ctx.stroke();
  };
  draw(40, 1);
  draw(120, 0.55);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
