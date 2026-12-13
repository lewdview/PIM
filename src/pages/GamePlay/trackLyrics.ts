// Canvas-rendered word lyrics painted directly ON the gameplay track surface.
//
// Words lie flat on the track (perspective-projected via the active POV's
// projection math), and notes/bursts are drawn OVER them by the draw loop.
// On when the song's day has an LRC file and the player's trackLyrics option is enabled.
// Each line is word-wrapped into rows that stretch to fill the full track width.

import { getArchetypeProjection, type PovMode } from "./projections";
import type { TrackArchetype } from "./archetypes";
import { supabase } from "@/services/supabaseClient";
import type { PoeticHtmlLayer } from "./poeticHtml";

// ── Types ────────────────────────────────────────────────────────────────────

export interface TimedWord {
  text: string;
  start: number; // seconds
  end: number; // seconds
  effect: WordEffect;
}

export interface TimedLine {
  start: number; // seconds
  end: number; // seconds
  words: TimedWord[];
  /** Display font picked at random per song (shared by all its lines). */
  font: string;
}

export type WordEffect = "pop" | "glow" | "rise" | "flash" | "bounce" | "fade";

const EFFECTS: WordEffect[] = ["pop", "glow", "rise", "flash", "bounce", "fade"];

// Display fonts — one is picked at random per song.
const LYRIC_FONTS: string[] = [
  `"JetBrains Mono", ui-monospace, monospace`,
  `Anton, Impact, "Arial Black", sans-serif`,
  `"Space Grotesk", system-ui, sans-serif`,
  `Impact, "Arial Black", sans-serif`,
  `Georgia, "Times New Roman", serif`,
];

// Track progress (0 = vanishing point, 1 = hit line) where the lyric block sits.
const LYRIC_PROGRESS = 0.38;
// Road-tilt foreshortening: text painted on the track is vertically compressed.
// Elongated per Bryan (2026-10-06) — tall type reads better at speed.
const ROAD_TILT = 0.9;
// Row upscale cap: a short row stretches to fill the track, but never beyond this
// multiple of its natural size (keeps single-word rows from going absurd).
const ROW_FILL_MAX = 2.0;
// Vertical gap between wrapped rows, as a multiple of row height.
const ROW_GAP = 1.15;

// ── LRC parsing ──────────────────────────────────────────────────────────────

const LRC_TAG_RE = /^\[(ti|ar|al|by|offset|length|re|ve):/i;
const LRC_LINE_RE = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)$/;

// One random karaoke style + one random font for the whole song.
function pickSongStyle(): { effect: WordEffect; font: string } {
  return {
    effect: EFFECTS[Math.floor(Math.random() * EFFECTS.length)],
    font: LYRIC_FONTS[Math.floor(Math.random() * LYRIC_FONTS.length)],
  };
}

export function parseLrc(text: string): TimedLine[] {
  const rawLines: { start: number; text: string }[] = [];

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || LRC_TAG_RE.test(line)) continue;
    const m = LRC_LINE_RE.exec(line);
    if (!m) continue;
    const min = parseInt(m[1], 10);
    const sec = parseInt(m[2], 10);
    const fracRaw = m[3] || "0";
    const frac = fracRaw.length >= 3 ? parseInt(fracRaw, 10) / 1000 : parseInt(fracRaw, 10) / 100;
    const content = (m[4] || "").trim();
    if (!content) continue;
    rawLines.push({ start: min * 60 + sec + frac, text: content });
  }

  rawLines.sort((a, b) => a.start - b.start);

  const { effect: songEffect, font: songFont } = pickSongStyle();

  return rawLines.map((rl, i) => {
    const nextStart = i + 1 < rawLines.length ? rawLines[i + 1].start : rl.start + 4;
    const end = Math.max(nextStart, rl.start + 0.5);
    const tokens = rl.text.split(/\s+/).filter(Boolean);
    const dur = end - rl.start;
    const words: TimedWord[] = tokens.map((t, wi) => ({
      text: t,
      start: rl.start + (dur * wi) / tokens.length,
      end: rl.start + (dur * (wi + 1)) / tokens.length,
      effect: songEffect,
    }));
    return { start: rl.start, end, words, font: songFont };
  });
}

// ── Published timings (LRC layer → public.lyric_timings) ─────────────────────

interface PublishedWord {
  word: string;
  start: number;
  end: number;
}

interface PublishedSegment {
  text: string;
  start: number;
  end: number;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : NaN);

/**
 * Build lines from a published row: each segment is a line, and its words keep
 * their real karaoke timings. A segment with no timed words falls back to an even
 * split of its text. Returns [] when the row has nothing usable.
 */
export function linesFromPublished(rawWords: unknown, rawSegments: unknown): TimedLine[] {
  const segments: PublishedSegment[] = (Array.isArray(rawSegments) ? rawSegments : [])
    .map((s) => ({ text: String(s?.text ?? "").trim(), start: num(s?.start), end: num(s?.end) }))
    .filter((s) => s.text && Number.isFinite(s.start))
    .sort((a, b) => a.start - b.start);
  if (!segments.length) return [];
  const words: PublishedWord[] = (Array.isArray(rawWords) ? rawWords : [])
    .map((w) => ({ word: String(w?.word ?? "").trim(), start: num(w?.start), end: num(w?.end) }))
    .filter((w) => w.word && Number.isFinite(w.start))
    .sort((a, b) => a.start - b.start);

  const { effect, font } = pickSongStyle();
  let wi = 0;
  return segments.map((seg, i) => {
    const nextStart = i + 1 < segments.length ? segments[i + 1].start : NaN;
    // Like parseLrc, a line stays up until the next one starts.
    const end = Math.max(
      Number.isFinite(nextStart) ? nextStart : Number.isFinite(seg.end) ? seg.end : seg.start + 4,
      seg.start + 0.5
    );
    // Words before the next line's start belong to this line (early words go to line 1).
    const lineWords: TimedWord[] = [];
    while (wi < words.length && (!Number.isFinite(nextStart) || words[wi].start < nextStart)) {
      const w = words[wi++];
      const wEnd = Number.isFinite(w.end) && w.end > w.start ? w.end : w.start + 0.3;
      lineWords.push({ text: w.word, start: w.start, end: Math.min(wEnd, end), effect });
    }
    if (!lineWords.length) {
      const tokens = seg.text.split(/\s+/).filter(Boolean);
      const dur = end - seg.start;
      tokens.forEach((t, k) =>
        lineWords.push({
          text: t,
          start: seg.start + (dur * k) / tokens.length,
          end: seg.start + (dur * (k + 1)) / tokens.length,
          effect,
        })
      );
    }
    return { start: seg.start, end, words: lineWords, font };
  });
}

async function loadPublishedLyrics(day: number): Promise<TimedLine[]> {
  try {
    const { data, error } = await supabase
      .from("lyric_timings")
      .select("words, segments")
      .eq("day", day)
      .maybeSingle();
    if (error || !data) return [];
    return linesFromPublished(data.words, data.segments);
  } catch {
    return [];
  }
}

function loadBundledLyrics(day: number): Promise<TimedLine[]> {
  const name = `day${String(day).padStart(3, "0")}.lrc`;
  return fetch(`/lyrics/${name}`)
    .then((res) => {
      if (!res.ok) throw new Error(`no lyrics for day ${day}`);
      return res.text();
    })
    .then(parseLrc)
    .catch(() => [] as TimedLine[]);
}

// ── Loading (cached per day) ─────────────────────────────────────────────────

const lyricsCache = new Map<number, Promise<TimedLine[]>>();

/**
 * Lyrics published from the LRC layer win, so edits show up without a redeploy;
 * the .lrc files bundled in public/lyrics cover days that were never published.
 */
export function loadLyricsForDay(day: number): Promise<TimedLine[]> {
  if (!Number.isFinite(day) || day < 1 || day > 366) return Promise.resolve([]);
  const cached = lyricsCache.get(day);
  if (cached) return cached;
  const p = loadPublishedLyrics(day).then((lines) => (lines.length ? lines : loadBundledLyrics(day)));
  lyricsCache.set(day, p);
  return p;
}

// ── Canvas renderer ──────────────────────────────────────────────────────────

export interface TrackLyricDrawOpts {
  W: number;
  H: number;
  /** Song playback time in seconds. */
  t: number;
  lines: TimedLine[];
  povMode: PovMode;
  archetype: TrackArchetype;
  stage: number;
  /** Active-word highlight, derived from the track's cover-art lane colors. */
  highlightColor?: string;
  /** Cover-art lane colors [A, B, C]: words take the Poetic Lines look (sung = A,
   *  active = white→B→A gradient with glow, still to come = B outline). */
  colors?: [string, string, string];
  /** HUD blocks (CSS px). The decal's far edge is pulled down the track to clear them. */
  avoid?: LyricAvoidRect[];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeOutCubic(u: number): number {
  return 1 - Math.pow(1 - u, 3);
}

// Flat fallback: per-word scaling at a single projected anchor. Used when the
// active POV has no road-like surface to paint onto (sideways / radial modes).
// ── Poetic colouring for road paint ─────────────────────────────────────────
// Same look as Poetic Lines: sung words in the cover's first colour, the sung-now word
// in a white→B→A gradient with a glow, words still to come as a B outline, each over a
// dark border in the colour opposite its fill. Draws at (x, y) with the context's own
// alignment; `size` is the font size in the current units, `left` true when the text
// starts at x (textAlign "left") so the gradient can be centred on the word.
type RoadWordState = "sung" | "active" | "todo";
function paintRoadWord(
  c: CanvasRenderingContext2D,
  text: string,
  x: number,
  size: number,
  state: RoadWordState,
  colors: [string, string, string],
  glowBoost: boolean,
  flashHue: number
): void {
  const [cA, cB] = colors;
  if (state === "sung") {
    borderText(c, text, x, 0, size, opposingBorder(cA));
    c.fillStyle = cA;
    c.fillText(text, x, 0);
    return;
  }
  if (state === "todo") {
    borderText(c, text, x, 0, size, opposingBorder(cB));
    c.lineWidth = Math.max(1.5, size * 0.035);
    c.strokeStyle = cB;
    c.strokeText(text, x, 0);
    return;
  }
  borderText(c, text, x, 0, size, opposingBorder(cB));
  if (flashHue >= 0) {
    c.fillStyle = `hsl(${flashHue}, 100%, 72%)`;
  } else {
    const g = c.createLinearGradient(0, -size / 2, 0, size / 2);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.55, cB);
    g.addColorStop(1, cA);
    c.fillStyle = g;
  }
  c.shadowColor = cB;
  c.shadowBlur = glowBoost ? 30 : 16;
  c.fillText(text, x, 0);
  c.shadowBlur = 0;
}

function roadColors(opts: TrackLyricDrawOpts): [string, string, string] {
  if (opts.colors) return opts.colors;
  const h = opts.highlightColor || "#ffffff";
  return [h, h, h];
}

function drawFlatTrackLyrics(ctx: CanvasRenderingContext2D, opts: TrackLyricDrawOpts): void {
  const { W, H, t, lines, povMode, archetype, stage } = opts;
  const colors = roadColors(opts);
  if (!lines.length || W <= 0 || H <= 0) return;

  // Find the active line for this song time.
  let line: TimedLine | null = null;
  for (const ln of lines) {
    if (t >= ln.start && t < ln.end) {
      line = ln;
      break;
    }
  }
  if (!line || line.words.length === 0) return;

  // Project the lyric anchor through the ACTIVE track POV so the words sit
  // on the real track surface (perspective-correct in every mode).
  const proj = getArchetypeProjection(1, LYRIC_PROGRESS, W, H, archetype, stage, t, povMode);
  // Defensive: exotic POV modes can return NaN/zero/offscreen projections.
  // Fall back to a centered on-track position so lyrics survive every POV change.
  const projOk =
    Number.isFinite(proj.x) && Number.isFinite(proj.y) &&
    Number.isFinite(proj.w) && Number.isFinite(proj.scale) && proj.scale > 0.01;
  const cx = projOk ? proj.x + proj.w / 2 : W / 2;
  const cy = projOk ? proj.y : H * 0.55;
  const scale = projOk ? Math.max(0.15, proj.scale) : 0.9;

  // BIG type: 9% of canvas height at full projection scale, never below 6%.
  const fontSize = Math.max(H * 0.06, H * 0.09 * Math.max(0.5, scale));
  ctx.save();
  ctx.font = `500 ${fontSize}px ${line.font}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  // Full track width at the lyric plane: lane 0's left edge to lane 2's right
  // edge through the same POV math, so wrapped rows truly fill the track.
  let trackW = W * 0.94;
  if (projOk) {
    const p0 = getArchetypeProjection(0, LYRIC_PROGRESS, W, H, archetype, stage, t, povMode);
    const p2 = getArchetypeProjection(2, LYRIC_PROGRESS, W, H, archetype, stage, t, povMode);
    const span = p2.x + p2.w - p0.x;
    if (Number.isFinite(span) && span > fontSize * 2) trackW = span;
  }

  const spacing = fontSize * 0.3;
  const widths = line.words.map((w) => ctx.measureText(w.text).width);
  // Row budget in font units: a row drawn at fill=1 exactly spans the track.
  const budget = trackW / scale;

  // Greedy word-wrap into rows that fit the track width.
  const rows: number[][] = [];
  let cur: number[] = [];
  let curW = 0;
  for (let i = 0; i < line.words.length; i++) {
    const wW = widths[i];
    if (cur.length > 0 && curW + spacing + wW > budget) {
      rows.push(cur);
      cur = [];
      curW = 0;
    }
    if (cur.length > 0) curW += spacing;
    cur.push(i);
    curW += wW;
  }
  if (cur.length > 0) rows.push(cur);

  // Per-row fill factor: stretch every row to fill the track width.
  // Short rows upscale (capped); a lone over-wide word shrinks to fit.
  const rowUnits = rows.map(
    (r) => r.reduce((a, i) => a + widths[i], 0) + spacing * (r.length - 1)
  );
  const rowFit = rowUnits.map((u) => Math.min(ROW_FILL_MAX, budget / Math.max(1, u)));
  const rowH = rowFit.map((f) => fontSize * scale * f * ROAD_TILT * ROW_GAP);
  const totalH = rowH.reduce((a, b) => a + b, 0);

  let activeIdx = -1;
  for (let i = 0; i < line.words.length; i++) {
    const w = line.words[i];
    if (t >= w.start && t < w.end) {
      activeIdx = i;
      break;
    }
  }

  let rowY = cy - totalH / 2;
  for (let r = 0; r < rows.length; r++) {
    const idxs = rows[r];
    const s = scale * rowFit[r]; // combined perspective + row-fill scale
    const rowScreenW = rowUnits[r] * s;
    let x = cx - rowScreenW / 2;
    const yc = rowY + rowH[r] / 2;

    for (const i of idxs) {
      const w = line.words[i];
      const wW = widths[i] * s;
      const isActive = i === activeIdx;
      const isSung = activeIdx >= 0 ? i < activeIdx : t >= w.end;
      const u = clamp01((t - w.start) / Math.max(0.001, w.end - w.start));

      ctx.save();
      // Word center in screen space.
      ctx.translate(x + wW / 2, yc);

      // Perspective stretch: full horizontal scale (track widens toward player),
      // vertical foreshortening (painted-on-road tilt).
      let sx = s;
      let sy = s * ROAD_TILT;
      let dy = 0;
      let alpha = 1;
      let glow = false;
      let flashHue = -1;

      switch (w.effect) {
        case "pop": {
          if (isActive) {
            const k = u < 0.55 ? 0.6 + 0.75 * (u / 0.55) : 1.35 - 0.23 * ((u - 0.55) / 0.45);
            sx *= k;
            sy *= k;
          }
          break;
        }
        case "glow": {
          glow = isActive;
          break;
        }
        case "rise": {
          if (isActive) dy = -11 * s * easeOutCubic(u);
          break;
        }
        case "flash": {
          if (isActive) flashHue = (u * 300) % 360;
          break;
        }
        case "bounce": {
          if (isActive) dy = -Math.abs(Math.sin(u * Math.PI * 2)) * 10 * s * (1 - u * 0.5);
          break;
        }
        case "fade": {
          if (isActive) alpha = 0.15 + 0.85 * u;
          break;
        }
      }

      ctx.translate(0, dy);
      ctx.scale(sx, sy);
      ctx.globalAlpha = alpha * (isActive ? 1 : isSung ? 0.92 : 0.75);

      // Draw centered: text was measured in font units, scale handles perspective.
      const drawX = -widths[i] / 2;
      paintRoadWord(ctx, w.text, drawX, fontSize, isActive ? "active" : isSung ? "sung" : "todo", colors, glow, flashHue);
      ctx.restore();

      x += wW + spacing * s;
    }
    rowY += rowH[r];
  }
  ctx.restore();
}

// ── Shared helpers ───────────────────────────────────────────────────────────

function findActiveLineIdx(lines: TimedLine[], t: number): number {
  for (let i = 0; i < lines.length; i++) {
    if (t >= lines[i].start && t < lines[i].end) return i;
  }
  return -1;
}

function findActiveWordIdx(line: TimedLine, t: number): number {
  for (let i = 0; i < line.words.length; i++) {
    const w = line.words[i];
    if (t >= w.start && t < w.end) return i;
  }
  return -1;
}

interface WordFx {
  k: number; // extra uniform scale
  dy: number; // vertical offset, in units of the word's font size
  alpha: number;
  glow: boolean;
  flashHue: number; // -1 = none
}

function wordFx(effect: WordEffect, isActive: boolean, u: number): WordFx {
  const fx: WordFx = { k: 1, dy: 0, alpha: 1, glow: false, flashHue: -1 };
  if (!isActive) return fx;
  switch (effect) {
    case "pop":
      fx.k = u < 0.55 ? 0.6 + 0.75 * (u / 0.55) : 1.35 - 0.23 * ((u - 0.55) / 0.45);
      break;
    case "glow":
      fx.glow = true;
      break;
    case "rise":
      fx.dy = -0.12 * easeOutCubic(u);
      break;
    case "flash":
      fx.flashHue = (u * 300) % 360;
      break;
    case "bounce":
      fx.dy = -Math.abs(Math.sin(u * Math.PI * 2)) * 0.11 * (1 - u * 0.5);
      break;
    case "fade":
      fx.alpha = 0.15 + 0.85 * u;
      break;
  }
  return fx;
}

// ── Road-painted renderer ────────────────────────────────────────────────────
//
// The line is typeset flat into an offscreen "decal", then laid onto the track
// in thin horizontal slices. Each slice is stretched to the real track width at
// its own depth, so the type is narrow at the horizon and widens toward the
// player — and it bends with curving / rolling archetypes like real road paint.

// Decal resolution (width). Height follows the wrapped rows.
const DECAL_W = 1024;
// Usable decal width (small margins so outlines/glow don't clip).
const DECAL_FILL = 0.94;
// Track progress of the decal's near (bottom) edge.
const DECAL_NEAR = 0.72;
// Never let the far edge run closer to the vanishing point than this.
const DECAL_FAR_MIN = 0.14;
// Converts decal aspect (h / w) into track-progress depth. Higher = longer, taller type.
const DECAL_DEPTH = 0.62;
// Depth samples along the track for the perspective warp.
const DECAL_SLICES = 48;
// Max wrapped rows before the type size steps down.
const DECAL_MAX_ROWS = 3;

interface DecalLayout {
  h: number;
}

// PERF: the road paint used to be typeset, painted and warped from scratch every frame.
// The typesetting only changes with the line, the painted decal only when the sung word
// (or its animation) moves on, and the warp only when the decal or the track shape does,
// so each of the three is kept until its input changes.
interface DecalTypeset {
  gen: number;
  fontPx: number;
  rows: number[][];
  widths: number[];
  spacing: number;
}
const typesetCache = new WeakMap<TimedLine, DecalTypeset>();
let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasure(): CanvasRenderingContext2D | null {
  if (measureCtx) return measureCtx;
  if (typeof document === "undefined") return null;
  const cv = document.createElement("canvas");
  cv.width = 8;
  cv.height = 8;
  measureCtx = cv.getContext("2d");
  return measureCtx;
}
let decalCanvas: HTMLCanvasElement | null = null;
let decalSig = "";
let decalLine: TimedLine | null = null;
let decalH = 0;
let decalVersion = 0;
let warpCanvas: HTMLCanvasElement | null = null;
let warpKey = "";
let warpBox = { x: 0, y: 0, w: 0, h: 0 };
let lastGeom = "";
/** Effects that redraw the sung word every frame; the rest hold still while a word is sung. */
const ANIMATED_FX: ReadonlySet<string> = new Set(["pop", "rise", "flash", "bounce", "fade"]);

function paintDecal(
  c: CanvasRenderingContext2D,
  line: TimedLine,
  t: number,
  colors: [string, string, string],
  rows: number[][],
  widths: number[],
  fontPx: number,
  spacing: number,
  budget: number
): DecalLayout {
  const rowUnits = rows.map((r) => r.reduce((a, i) => a + widths[i], 0) + spacing * (r.length - 1));
  const rowFit = rowUnits.map((u) => Math.min(ROW_FILL_MAX, budget / Math.max(1, u)));
  const rowH = rowFit.map((f) => fontPx * f * 1.04);
  const pad = fontPx * 0.28;
  const h = Math.ceil(rowH.reduce((a, b) => a + b, 0) + pad * 2);

  const activeIdx = findActiveWordIdx(line, t);
  c.font = `500 ${fontPx}px ${line.font}`;
  c.textBaseline = "middle";
  c.textAlign = "center";
  c.lineJoin = "round";

  let rowY = pad;
  for (let r = 0; r < rows.length; r++) {
    const s = rowFit[r];
    let x = DECAL_W / 2 - (rowUnits[r] * s) / 2;
    const yc = rowY + rowH[r] / 2;
    for (const i of rows[r]) {
      const w = line.words[i];
      const wW = widths[i] * s;
      const isActive = i === activeIdx;
      const isSung = activeIdx >= 0 ? i < activeIdx : t >= w.end;
      const u = clamp01((t - w.start) / Math.max(0.001, w.end - w.start));
      const fx = wordFx(w.effect, isActive, u);

      c.save();
      c.translate(x + wW / 2, yc + fx.dy * fontPx * s);
      c.scale(s * fx.k, s * fx.k);
      c.globalAlpha = fx.alpha * (isActive ? 1 : isSung ? 0.92 : 0.75);
      paintRoadWord(c, w.text, 0, fontPx, isActive ? "active" : isSung ? "sung" : "todo", colors, fx.glow, fx.flashHue);
      c.restore();

      x += wW + spacing * s;
    }
    rowY += rowH[r];
  }

  // Distance haze: the far (top) edge of the paint fades toward the horizon.
  // Baked into the decal so overlapping warp slices don't stripe.
  c.save();
  c.globalCompositeOperation = "destination-in";
  const haze = c.createLinearGradient(0, 0, 0, h);
  haze.addColorStop(0, "rgba(0,0,0,0.45)");
  haze.addColorStop(1, "rgba(0,0,0,1)");
  c.fillStyle = haze;
  c.fillRect(0, 0, DECAL_W, h);
  c.restore();
  return { h };
}

export function drawTrackLyrics(ctx: CanvasRenderingContext2D, opts: TrackLyricDrawOpts): void {
  const { W, H, t, lines, povMode, archetype, stage } = opts;
  if (!lines.length || W <= 0 || H <= 0) return;
  const li = findActiveLineIdx(lines, t);
  if (li < 0) return;
  const line = lines[li];
  if (line.words.length === 0) return;
  const colors = roadColors(opts);

  // ── Typeset flat: shrink type until the line wraps into ≤ DECAL_MAX_ROWS rows.
  const budget = DECAL_W * DECAL_FILL;
  let set = typesetCache.get(line);
  if (!set || set.gen !== fontGen) {
    const measure = getMeasure();
    if (!measure) return drawFlatTrackLyrics(ctx, opts);
    let fontPx = 180;
    let rows: number[][] = [];
    let widths: number[] = [];
    let spacing = 0;
    for (;;) {
      measure.font = `500 ${fontPx}px ${line.font}`;
      spacing = fontPx * 0.28;
      widths = line.words.map((w) => measure.measureText(w.text).width);
      rows = [];
      let cur: number[] = [];
      let curW = 0;
      for (let i = 0; i < widths.length; i++) {
        if (cur.length > 0 && curW + spacing + widths[i] > budget) {
          rows.push(cur);
          cur = [];
          curW = 0;
        }
        if (cur.length > 0) curW += spacing;
        cur.push(i);
        curW += widths[i];
      }
      if (cur.length > 0) rows.push(cur);
      if (rows.length <= DECAL_MAX_ROWS || fontPx <= 90) break;
      fontPx = Math.round(fontPx * 0.86);
    }
    set = { gen: fontGen, fontPx, rows, widths, spacing };
    typesetCache.set(line, set);
  }
  const { fontPx, rows, widths, spacing } = set;

  // ── Paint the decal, only when what it shows has changed.
  const activeIdx = findActiveWordIdx(line, t);
  let sung = 0;
  if (activeIdx < 0) for (const w of line.words) if (t >= w.end) sung++;
  const activeWord = activeIdx >= 0 ? line.words[activeIdx] : null;
  const moving = activeWord && ANIMATED_FX.has(activeWord.effect) ? t.toFixed(3) : "";
  const sig = `${li}|${fontGen}|${colors.join(",")}|${activeIdx}|${sung}|${moving}|${line.words.length}|${line.start}`;
  if (!decalCanvas && typeof document !== "undefined") decalCanvas = document.createElement("canvas");
  if (!decalCanvas) return drawFlatTrackLyrics(ctx, opts);
  if (sig !== decalSig || line !== decalLine) {
    // Rough decal height first (to size the offscreen), then paint for real.
    const estH = Math.ceil(fontPx * (ROW_FILL_MAX * 1.04 * rows.length + 0.6));
    // Only ever grow the backing store; reallocating every repaint is costly.
    if (decalCanvas.width < DECAL_W) decalCanvas.width = DECAL_W;
    if (decalCanvas.height < estH) decalCanvas.height = estH;
    const c = decalCanvas.getContext("2d");
    if (!c) return drawFlatTrackLyrics(ctx, opts);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, decalCanvas.width, decalCanvas.height);
    decalH = paintDecal(c, line, t, colors, rows, widths, fontPx, spacing, budget).h;
    decalSig = sig;
    decalLine = line;
    decalVersion++;
  }

  // ── Map decal onto the track surface.
  let depth = Math.min(DECAL_NEAR - DECAL_FAR_MIN, Math.max(0.12, (decalH / DECAL_W) * DECAL_DEPTH));
  let far = DECAL_NEAR - depth;
  // Keep the painted block out from under the HUD (portrait phones put the far end of the
  // road right where the combo / dials sit): start it below the lowest block over the road.
  if (opts.avoid && opts.avoid.length) {
    const pf = getArchetypeProjection(1, far, W, H, archetype, stage, t, povMode);
    const roadL = W * 0.18, roadR = W * 0.82;
    let floorY = -Infinity;
    for (const r of opts.avoid) if (r.x1 > roadL && r.x0 < roadR && r.y0 < H * 0.6) floorY = Math.max(floorY, r.y1 + 8);
    if (Number.isFinite(pf.y) && pf.y < floorY) {
      while (far < DECAL_NEAR - 0.12) {
        const q = getArchetypeProjection(1, far, W, H, archetype, stage, t, povMode);
        if (!Number.isFinite(q.y) || q.y >= floorY) break;
        far += 0.02;
      }
      depth = DECAL_NEAR - far;
    }
  }
  const N = DECAL_SLICES;
  const left = new Array<number>(N + 1);
  const right = new Array<number>(N + 1);
  const ys = new Array<number>(N + 1);
  for (let k = 0; k <= N; k++) {
    const p = far + (depth * k) / N;
    const p0 = getArchetypeProjection(0, p, W, H, archetype, stage, t, povMode);
    const p2 = getArchetypeProjection(2, p, W, H, archetype, stage, t, povMode);
    const l = p0.x;
    const r = p2.x + p2.w;
    const y = (p0.y + p2.y) / 2;
    // Bail to the flat renderer when the POV has no forward-running road:
    // bad numbers, collapsed width, or a surface that doesn't run top→bottom.
    if (!Number.isFinite(l) || !Number.isFinite(r) || !Number.isFinite(y) || r - l < 4) {
      return drawFlatTrackLyrics(ctx, opts);
    }
    if (k > 0 && y <= ys[k - 1]) return drawFlatTrackLyrics(ctx, opts);
    // Slight inset so the paint sits inside the rails.
    const inset = (r - l) * 0.03;
    left[k] = l + inset;
    right[k] = r - inset;
    ys[k] = y;
  }
  if (ys[N] - ys[0] < 10) return drawFlatTrackLyrics(ctx, opts);

  // Walk whole screen rows (2px bands) so slices tile exactly — overlapping
  // fractional slices double up the alpha on faded words and show as stripes.
  const src = decalCanvas;
  const BAND = 2;
  const yTop = Math.ceil(ys[0]);
  const yBot = Math.floor(ys[N]);
  const warp = (g: CanvasRenderingContext2D) => {
    // Screen y → fractional sample index (ys is strictly increasing).
    let j = 0;
    const sampleAt = (y: number): number => {
      while (j < N - 1 && ys[j + 1] < y) j++;
      return j + clamp01((y - ys[j]) / Math.max(1e-6, ys[j + 1] - ys[j]));
    };
    g.imageSmoothingEnabled = true;
    for (let y = yTop; y < yBot; y += BAND) {
      const yEnd = Math.min(yBot, y + BAND);
      const f0 = sampleAt(y);
      const f1 = sampleAt(yEnd);
      const fm = (f0 + f1) / 2;
      const k = Math.min(N - 1, Math.floor(fm));
      const fr = fm - k;
      const x0 = left[k] + (left[k + 1] - left[k]) * fr;
      const x1 = right[k] + (right[k + 1] - right[k]) * fr;
      const sy0 = (f0 / N) * decalH;
      const sy1 = (f1 / N) * decalH;
      if (sy1 - sy0 <= 0 || x1 - x0 <= 0) continue;
      g.drawImage(src, 0, sy0, DECAL_W, sy1 - sy0, x0, y, x1 - x0, yEnd - y);
    }
  };

  // The ~150 slices are the expensive part. While neither the decal nor the track shape
  // changes (most frames on a straight track), the warped paint is kept and stamped once.
  let geom = `${W}|${H}`;
  for (let k = 0; k <= N; k += 4) geom += `|${Math.round(left[k] * 4)},${Math.round(right[k] * 4)},${Math.round(ys[k] * 4)}`;
  const m = ctx.getTransform();
  const res = Math.hypot(m.a, m.b);
  const upright = Math.abs(m.b) < 1e-6 && Math.abs(m.c) < 1e-6 && res > 0;
  const key = `${decalVersion}|${geom}|${res}`;
  const still = upright && geom === lastGeom;
  lastGeom = geom;
  ctx.save();
  if (still && typeof document !== "undefined") {
    if (key !== warpKey) {
      let minX = Infinity;
      let maxX = -Infinity;
      for (let k = 0; k <= N; k++) {
        if (left[k] < minX) minX = left[k];
        if (right[k] > maxX) maxX = right[k];
      }
      // Even origin so the cached paint lands on whole device pixels at 1x, 1.5x and 2x.
      const bx = Math.floor(minX / 2) * 2 - 2;
      const by = Math.floor(yTop / 2) * 2;
      const bw = Math.ceil(maxX - bx) + 2;
      const bh = yBot - by;
      if (!warpCanvas) warpCanvas = document.createElement("canvas");
      const pw = Math.max(2, Math.ceil(bw * res));
      const ph = Math.max(2, Math.ceil(bh * res));
      if (warpCanvas.width < pw) warpCanvas.width = pw;
      if (warpCanvas.height < ph) warpCanvas.height = ph;
      const g = warpCanvas.getContext("2d");
      if (g) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, warpCanvas.width, warpCanvas.height);
        g.setTransform(res, 0, 0, res, -bx * res, -by * res);
        warp(g);
        warpBox = { x: bx, y: by, w: pw, h: ph };
        warpKey = key;
      }
    }
    if (key === warpKey) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(warpCanvas as HTMLCanvasElement, 0, 0, warpBox.w, warpBox.h, warpBox.x, warpBox.y, warpBox.w / res, warpBox.h / res);
    } else {
      warp(ctx);
    }
  } else {
    warp(ctx);
  }
  ctx.restore();
}

// ── "Lyric Cinema" background ────────────────────────────────────────────────
//
// Full-screen kinetic typography painted on the canvas BEFORE the track:
// the current line set big along the sky with a chromatic-split hero word, the next line ghosted beneath, the
// previous line drifting away on change, and slow drifting light motes.

export interface LyricBackdropOpts {
  W: number;
  H: number;
  t: number;
  lines: TimedLine[];
  /** Cover-art lane colors: [accent A, accent B, accent C]. */
  colors: [string, string, string];
  /** Player's "Background animation" setting. Off = static layout: lyrics still
   *  advance and highlight, but nothing drifts, pulses, slams or sparkles. */
  animate: boolean;
  /** Which part to paint: the wash + motes ("backdrop"), the words ("text"), or both. */
  layer?: "all" | "backdrop" | "text";
  /** HUD blocks the words must not cover, in the same CSS-px space as W/H. The line is
   *  narrowed to the free gap around centre, or dropped below a block that sits on centre. */
  avoid?: LyricAvoidRect[];
}

export type LyricAvoidRect = { x0: number; y0: number; x1: number; y1: number };

/** Fit the sung line into the space the HUD leaves free. Pure: exported for tests. */
export function lyricBand(W: number, H: number, avoid: LyricAvoidRect[] | undefined): { baseY: number; maxW: number; fontPx: number } {
  let fontPx = H * 0.11;
  let baseY = H * 0.17;
  const pad = 14;
  const fullW = W * 0.9;
  if (!avoid || avoid.length === 0) return { baseY, maxW: fullW, fontPx };
  const cx = W / 2;
  const halfFreeAt = (y: number, size: number) => {
    let half = fullW / 2;
    for (const r of avoid) {
      if (r.y1 < y - size * 0.55 || r.y0 > y + size * 0.55) continue;
      if (r.x0 <= cx && r.x1 >= cx) return 0;
      half = Math.min(half, r.x0 > cx ? r.x0 - cx - pad : cx - r.x1 - pad);
    }
    return Math.max(0, half);
  };
  let half = halfFreeAt(baseY, fontPx);
  if (half * 2 < W * 0.34) {
    // Something sits on centre (or the gap is a sliver): drop below whatever blocks centre.
    const blockers = avoid.filter((r) => r.y0 < baseY + fontPx && (r.x0 <= cx + W * 0.17 && r.x1 >= cx - W * 0.17));
    const below = Math.max(...blockers.map((r) => r.y1), baseY);
    fontPx = Math.min(fontPx, H * 0.085);
    baseY = Math.min(H * 0.5, below + pad + fontPx * 0.55);
    half = halfFreeAt(baseY, fontPx);
    if (half * 2 < W * 0.3) half = fullW / 2; // nowhere better: keep the full line, readable
  }
  return { baseY, maxW: Math.min(fullW, half * 2), fontPx };
}

// Append a 2-digit hex alpha; non-#rrggbb colors fall back to white.
function hexA(c: string, aa: string): string {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c + aa;
  if (/^#[0-9a-f]{3}$/i.test(c)) return "#" + c[1] + c[1] + c[2] + c[2] + c[3] + c[3] + aa;
  return "#ffffff" + aa;
}

/** A dark tone on the opposite side of the colour wheel, used to border cover-coloured letters. */
function opposingBorder(c: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c);
  if (!m) return "#050402";
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  if (max !== min) {
    const d = max - min;
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return `hsl(${Math.round((h + 180) % 360)}, 85%, 11%)`;
}

/** Paint the border first so the fill sits on top of it. */
function borderText(ctx: CanvasRenderingContext2D, txt: string, x: number, y: number, size: number, color: string): void {
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, size * 0.09);
  ctx.strokeStyle = color;
  ctx.strokeText(txt, x, y);
}

const BACKDROP_FONT = `Anton, Impact, "Arial Black", sans-serif`;
const MOTE_COUNT = 34;

type CenteredLayout = { size: number; widths: number[]; spacing: number; total: number };
// PERF: line layout only changes with the line and the screen size, so measure once, not every frame.
const centeredLayoutCache = new WeakMap<TimedLine, Map<string, CenteredLayout>>();
// Measurements taken in a fallback font are wrong once Anton (or any web font) arrives,
// so every finished font load starts a fresh cache generation.
let fontGen = 0;
if (typeof document !== 'undefined' && document.fonts?.addEventListener) {
  document.fonts.addEventListener('loadingdone', () => {
    fontGen++;
  });
}

function layoutLineCentered(ctx: CanvasRenderingContext2D, line: TimedLine, maxW: number, fontPx: number): CenteredLayout {
  const key = `${fontGen}|${Math.round(maxW)}|${Math.round(fontPx * 10)}`;
  let byLine = centeredLayoutCache.get(line);
  const hit = byLine?.get(key);
  if (hit) return hit;
  const res = measureLineCentered(ctx, line, maxW, fontPx);
  if (!byLine) {
    byLine = new Map();
    centeredLayoutCache.set(line, byLine);
  }
  if (byLine.size > 8) byLine.clear();
  byLine.set(key, res);
  return res;
}

function measureLineCentered(
  ctx: CanvasRenderingContext2D,
  line: TimedLine,
  maxW: number,
  fontPx: number
): CenteredLayout {
  ctx.font = `400 ${fontPx}px ${BACKDROP_FONT}`;
  const widths = line.words.map((w) => ctx.measureText(w.text.toUpperCase()).width);
  const spacing = fontPx * 0.24;
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (widths.length - 1);
  const fit = total > maxW ? maxW / total : 1;
  return {
    size: fontPx * fit,
    widths: widths.map((w) => w * fit),
    spacing: spacing * fit,
    total: total * fit,
  };
}

// ── Poetic Lines word motion: random entrances + decay ──────────────────────
//
// Every word gets its own entrance, picked at random but fixed per word (seeded from the
// line's start time and the word's place), so a replay looks the same. Once sung, a word
// decays: it sinks, tilts, shrinks and dims to an ember while shedding cover-coloured ash.
// Both renderers (canvas text and HTML-in-Canvas) use these, so they move identically.

export type PoeticEntrance = "slam" | "pop" | "rise" | "drop" | "spin" | "stretch" | "glitch" | "bounce";
const ENTRANCES: PoeticEntrance[] = ["slam", "pop", "rise", "drop", "spin", "stretch", "glitch", "bounce"];
/** Seconds a sung word takes to decay to an ember. */
const DECAY_S = 1.6;
/** Opacity a fully decayed word keeps (relative to its sung look). */
const DECAY_FLOOR = 0.18;
const ASH_PER_WORD = 7;

function hash01(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}
function wordSeed(line: TimedLine, i: number): number {
  return hash01(line.start * 1000 + i * 7.31);
}
export function entranceFor(line: TimedLine, i: number): PoeticEntrance {
  return ENTRANCES[Math.floor(wordSeed(line, i) * ENTRANCES.length) % ENTRANCES.length];
}

interface WordPose {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  rot: number;
  alpha: number;
  /** Chromatic split distance for the hero ghosts. */
  split: number;
}
const REST: WordPose = { dx: 0, dy: 0, sx: 1, sy: 1, rot: 0, alpha: 1, split: 0 };

/** Pose of the word being sung, `u` = 0..1 through the word. */
function entrancePose(kind: PoeticEntrance, u: number, size: number, seed: number): WordPose {
  const p = { ...REST, split: size * 0.035 * (1 - u) };
  const e = easeOutCubic(clamp01(u / 0.35));
  switch (kind) {
    case "slam": {
      const k = u < 0.2 ? 1.45 - 0.5 * (u / 0.2) : 0.95 + 0.05 * clamp01((u - 0.2) / 0.3);
      p.sx = p.sy = k;
      break;
    }
    case "pop": {
      const k = u < 0.3 ? 0.55 + 0.75 * (u / 0.3) : 1.3 - 0.3 * clamp01((u - 0.3) / 0.4);
      p.sx = p.sy = k;
      break;
    }
    case "rise":
      p.dy = (1 - e) * size * 0.45;
      p.alpha = 0.25 + 0.75 * e;
      break;
    case "drop": {
      // Falls in from above and lands with a small bounce.
      const land = clamp01(u / 0.28);
      p.dy = land < 1 ? -(1 - land * land) * size * 0.7 : -Math.abs(Math.sin((u - 0.28) * 9)) * size * 0.06 * (1 - u);
      break;
    }
    case "spin":
      p.rot = (seed < 0.5 ? -1 : 1) * (1 - e) * 0.5;
      p.sx = p.sy = 0.7 + 0.3 * e;
      break;
    case "stretch":
      p.sx = 1 + 0.6 * (1 - e);
      p.sy = 1 - 0.4 * (1 - e);
      break;
    case "glitch": {
      // Hard sideways jumps that settle, with a wider colour split.
      const step = Math.floor(u * 24);
      const j = (hash01(seed * 97 + step) - 0.5) * 2;
      p.dx = j * size * 0.12 * (1 - e);
      p.split = size * 0.09 * (1 - u * 0.7);
      break;
    }
    case "bounce":
      p.dy = -Math.abs(Math.sin(u * Math.PI * 2)) * size * 0.16 * (1 - u * 0.5);
      break;
  }
  return p;
}

/** Pose of a sung word `age` seconds after it ended. */
function decayPose(age: number, size: number, seed: number): WordPose {
  const k = easeOutCubic(clamp01(age / DECAY_S));
  return {
    dx: (seed - 0.5) * size * 0.08 * k,
    dy: size * 0.16 * k,
    sx: 1 - 0.1 * k,
    sy: 1 - 0.14 * k,
    rot: (seed - 0.5) * 0.12 * k,
    alpha: 1 - (1 - DECAY_FLOOR) * k,
    split: 0,
  };
}

/** Ash falling off a decaying word: stateless, a function of the word's age. */
function drawAsh(ctx: CanvasRenderingContext2D, cx: number, cy: number, ww: number, size: number, age: number, seed: number, color: string): void {
  if (age <= 0 || age >= DECAY_S * 1.4) return;
  const life = age / (DECAY_S * 1.4);
  ctx.fillStyle = color;
  for (let k = 0; k < ASH_PER_WORD; k++) {
    const r1 = hash01(seed * 31 + k * 1.7);
    const r2 = hash01(seed * 53 + k * 2.3);
    const delay = r2 * 0.35;
    const a = clamp01((life - delay) / (1 - delay));
    if (a <= 0 || a >= 1) continue;
    const x = cx + (r1 - 0.5) * ww * 0.9 + Math.sin(age * 3 + k) * size * 0.05;
    const y = cy + size * 0.25 + a * size * (0.6 + r2 * 0.9);
    const sz = Math.max(1.5, size * (0.02 + r1 * 0.025)) * (1 - a * 0.5);
    ctx.globalAlpha = 0.75 * (1 - a);
    ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
  }
}

/** Where each word of a line sits, and how it is moving at time t. */
interface PlacedWord {
  i: number;
  cx: number;
  state: "sung" | "active" | "todo";
  pose: WordPose;
  /** 0..1 through the word while active. */
  u: number;
  /** Seconds since the word ended (sung words only). */
  age: number;
  seed: number;
}
function placeWords(line: TimedLine, L: CenteredLayout, W: number, t: number, activeIdx: number, animate: boolean): PlacedWord[] {
  const out: PlacedWord[] = [];
  let x = W / 2 - L.total / 2;
  for (let i = 0; i < line.words.length; i++) {
    const w = line.words[i];
    const ww = L.widths[i];
    const seed = wordSeed(line, i);
    const isActive = i === activeIdx;
    const isSung = activeIdx >= 0 ? i < activeIdx : t >= w.end;
    const u = clamp01((t - w.start) / Math.max(0.001, w.end - w.start));
    const age = Math.max(0, t - w.end);
    const state = isActive ? "active" : isSung ? "sung" : "todo";
    const pose = !animate
      ? REST
      : isActive
        ? entrancePose(entranceFor(line, i), u, L.size, seed)
        : isSung
          ? decayPose(age, L.size, seed)
          : REST;
    out.push({ i, cx: x + ww / 2, state, pose, u, age, seed });
    x += ww + L.spacing;
  }
  return out;
}

function applyPose(ctx: CanvasRenderingContext2D, x: number, y: number, p: WordPose): void {
  ctx.translate(x + p.dx, y + p.dy);
  if (p.rot) ctx.rotate(p.rot);
  if (p.sx !== 1 || p.sy !== 1) ctx.scale(p.sx, p.sy);
}

export function drawLyricBackdrop(ctx: CanvasRenderingContext2D, o: LyricBackdropOpts): void {
  const { W, H, t, lines, colors, animate, layer = "all" } = o;
  if (W <= 0 || H <= 0) return;
  const [cA, cB, cC] = colors;
  const edgeA = opposingBorder(cA);
  const edgeB = opposingBorder(cB);
  const edgeC = opposingBorder(cC);

  ctx.save();

  if (layer !== "text") {
    // ── Breathing color wash.
    const breathe = animate ? 0.5 + 0.5 * Math.sin(t * 0.6) : 0.5;
    const wash = ctx.createRadialGradient(W * (0.3 + 0.4 * breathe), H * 0.18, 0, W / 2, H * 0.3, Math.max(W, H) * 0.9);
    wash.addColorStop(0, hexA(cA, "38"));
    wash.addColorStop(0.45, hexA(cB, "18"));
    wash.addColorStop(1, "#00000000");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);

    // ── Drifting light motes (stateless: positions are a function of time).
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; animate && i < MOTE_COUNT; i++) {
      const seed = i * 12.9898;
      const rx = (Math.sin(seed) * 43758.5453) % 1;
      const ry = (Math.sin(seed * 1.7) * 24634.6345) % 1;
      const speed = 0.012 + Math.abs(rx) * 0.02;
      const x = (Math.abs(rx) * W + Math.sin(t * 0.4 + i) * 24) % W;
      const y = H - ((((Math.abs(ry) + t * speed) % 1) + 1) % 1) * H;
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 1.3 + i * 2.1));
      const r = 1 + (i % 3);
      ctx.globalAlpha = 0.35 * tw;
      ctx.fillStyle = i % 3 === 0 ? cA : i % 3 === 1 ? cB : cC;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
  }
  if (layer === "backdrop") {
    ctx.restore();
    return;
  }

  const li = findActiveLineIdx(lines, t);
  if (li < 0) {
    ctx.restore();
    return;
  }
  const line = lines[li];
  const activeIdx = findActiveWordIdx(line, t);
  const lineAge = t - line.start;
  const { baseY, maxW, fontPx: lineFont } = lyricBand(W, H, o.avoid);

  // ── Previous line drifts up and dissolves during the first 0.45s of a new line; each
  // word keeps decaying (and shedding ash) from wherever it had got to.
  if (animate && li > 0 && lineAge < 0.45) {
    const prev = lines[li - 1];
    const k = easeOutCubic(lineAge / 0.45);
    const P = layoutLineCentered(ctx, prev, maxW, lineFont);
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    const py = baseY - k * H * 0.08;
    for (const pw of placeWords(prev, P, W, t, -1, true)) {
      const txt = prev.words[pw.i].text.toUpperCase();
      ctx.save();
      drawAsh(ctx, pw.cx + pw.pose.dx, py + pw.pose.dy, P.widths[pw.i], P.size, pw.age, pw.seed, cA);
      ctx.restore();
      ctx.save();
      applyPose(ctx, pw.cx, py, pw.pose);
      ctx.font = `400 ${P.size}px ${BACKDROP_FONT}`;
      ctx.globalAlpha = 0.92 * pw.pose.alpha * (1 - k);
      borderText(ctx, txt, 0, 0, P.size, edgeA);
      ctx.fillStyle = cA;
      ctx.fillText(txt, 0, 0);
      ctx.restore();
    }
  }

  // ── Current line: big, set across the sky; each word enters its own way and decays once sung.
  const intro = animate ? easeOutCubic(clamp01(lineAge / 0.35)) : 1;
  const L = layoutLineCentered(ctx, line, maxW, lineFont);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const y = baseY + (1 - intro) * H * 0.05;
  const placed = placeWords(line, L, W, t, activeIdx, animate);
  for (const pw of placed) {
    const w = line.words[pw.i];
    const txt = w.text.toUpperCase();
    const ww = L.widths[pw.i];
    const p = pw.pose;
    if (pw.state === "sung" && animate) {
      ctx.save();
      drawAsh(ctx, pw.cx + p.dx, y + p.dy, ww, L.size, pw.age, pw.seed, cA);
      ctx.restore();
    }
    ctx.save();
    applyPose(ctx, pw.cx, y, p);
    ctx.font = `400 ${L.size}px ${BACKDROP_FONT}`;
    if (pw.state === "active") {
      if (animate && p.split > 0) {
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.55 * intro * p.alpha;
        ctx.fillStyle = cA;
        ctx.fillText(txt, -p.split, 0);
        ctx.fillStyle = cB;
        ctx.fillText(txt, p.split, 0);
        ctx.globalCompositeOperation = "source-over";
      }
      // Gradient-filled hero word with glow.
      const g = ctx.createLinearGradient(0, -L.size / 2, 0, L.size / 2);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.55, cB);
      g.addColorStop(1, cA);
      ctx.globalAlpha = intro * p.alpha;
      borderText(ctx, txt, 0, 0, L.size, edgeB);
      ctx.shadowColor = cB;
      // PERF: capped; at L.size * 0.45 the blur radius grew to 40px+ on large screens.
      ctx.shadowBlur = Math.min(18, L.size * 0.45);
      ctx.fillStyle = g;
      ctx.fillText(txt, 0, 0);
      ctx.shadowBlur = 0;
      // Underline sweep tracks word progress.
      ctx.fillStyle = cC;
      ctx.fillRect(-ww / 2, L.size * 0.52, ww * pw.u, Math.max(2, L.size * 0.045));
    } else if (pw.state === "sung") {
      // Sung words take the cover's first colour, then decay.
      ctx.globalAlpha = 0.92 * intro * p.alpha;
      borderText(ctx, txt, 0, 0, L.size, edgeA);
      ctx.fillStyle = cA;
      ctx.fillText(txt, 0, 0);
    } else {
      // Words still to come: a cover-coloured outline over a dark opposing border.
      ctx.globalAlpha = 0.75 * intro;
      borderText(ctx, txt, 0, 0, L.size, edgeB);
      ctx.lineWidth = Math.max(1.5, L.size * 0.03);
      ctx.strokeStyle = cB;
      ctx.strokeText(txt, 0, 0);
    }
    ctx.restore();
  }

  // ── Next line, ghosted beneath.
  const next = lines[li + 1];
  if (next && next.words.length) {
    const N = layoutLineCentered(ctx, next, maxW * 0.8, H * 0.045);
    ctx.font = `400 ${N.size}px ${BACKDROP_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.globalAlpha = 0.55 * intro;
    const nextTxt = next.words.map((w) => w.text.toUpperCase()).join(" ");
    borderText(ctx, nextTxt, W / 2, baseY + L.size * 0.95, N.size, edgeC);
    ctx.fillStyle = cC;
    ctx.fillText(nextTxt, W / 2, baseY + L.size * 0.95);
  }

  ctx.restore();
}

// ── Poetic Lines through HTML-in-Canvas ─────────────────────────────────────
//
// Same layout and motion as the "text" layer of drawLyricBackdrop, but every piece of type
// is a real HTML element inside the overlay canvas (see poeticHtml.ts). The DOM is rebuilt
// only when a line, a sung word or the screen size changes; each frame just places the
// browser's snapshots with canvas transforms. Returns false if anything threw, after
// clearing what was drawn, so the caller can paint the canvas-text version instead.

export function drawLyricTextHtml(ctx: CanvasRenderingContext2D, layer: PoeticHtmlLayer, o: LyricBackdropOpts): boolean {
  const { W, H, t, lines, colors, animate } = o;
  if (layer.disabled) return false;
  if (W <= 0 || H <= 0) return true;
  const li = findActiveLineIdx(lines, t);
  if (li < 0) return true;
  const [cA, cB, cC] = colors;
  const eA = opposingBorder(cA);
  const eB = opposingBorder(cB);
  const eC = opposingBorder(cC);
  const colorKey = `${cA}${cB}${cC}`;
  const line = lines[li];
  const activeIdx = findActiveWordIdx(line, t);
  const lineAge = t - line.start;
  const { baseY, maxW, fontPx: lineFont } = lyricBand(W, H, o.avoid);
  const L = layoutLineCentered(ctx, line, maxW, lineFont);
  const baseVars = (size: number): Record<string, string> => ({
    "--cA": cA, "--cB": cB, "--cC": cC, "--eA": eA, "--eB": eB, "--eC": eC,
    "--bw": `${Math.max(2, size * 0.09)}px`,
    "--ow": `${Math.max(1.5, size * 0.03)}px`,
  });

  ctx.save();
  try {
    // Every look a word can take (still to come, sung, hero + its two colour ghosts) is built
    // a line ahead under its own name, so the browser already has a picture of each when it
    // is needed: nothing is drawn from a stale snapshot when a word or line changes.
    const wordSpec = (txt: string, width: number, size: number, cls: "sung" | "todo" | "") => ({
      size, spacing: 0, pad: size * 0.25,
      words: [{ text: txt, width, cls }],
      vars: baseVars(size),
    });
    const buildLine = (lidx: number): CenteredLayout => {
      const ln = lines[lidx];
      const LL = layoutLineCentered(ctx, ln, maxW, lineFont);
      const key = `${fontGen}|${Math.round(LL.size * 10)}|${colorKey}`;
      ln.words.forEach((w, i) => {
        const txt = w.text.toUpperCase();
        const ww = LL.widths[i];
        const glowRoom = { ...wordSpec(txt, ww, LL.size, ""), pad: LL.size * 1.1 }; // the snapshot is cut at the border box
        layer.set(`L${lidx}.${i}.todo`, key, () => wordSpec(txt, ww, LL.size, "todo"));
        layer.set(`L${lidx}.${i}.sung`, key, () => wordSpec(txt, ww, LL.size, "sung"));
        layer.set(`L${lidx}.${i}.hero`, key, () => ({ ...glowRoom, inner: true }));
        layer.set(`L${lidx}.${i}.ga`, key, () => ({ ...glowRoom, vars: { ...baseVars(LL.size), "--g": cA, "--bw": "0px" } }), "ghost");
        layer.set(`L${lidx}.${i}.gb`, key, () => ({ ...glowRoom, vars: { ...baseVars(LL.size), "--g": cB, "--bw": "0px" } }), "ghost");
      });
      return LL;
    };
    const buildNext = (lidx: number) => {
      const ln = lines[lidx];
      if (!ln || !ln.words.length) return null;
      const N = layoutLineCentered(ctx, ln, maxW * 0.8, H * 0.045);
      layer.set(`N${lidx}`, `${fontGen}|${Math.round(N.size * 10)}|${colorKey}`, () => ({
        size: N.size, spacing: N.spacing, pad: N.size * 0.25,
        words: ln.words.map((w, i) => ({ text: w.text.toUpperCase(), width: N.widths[i], cls: "" as const })),
        vars: baseVars(N.size),
      }), "next");
      return N;
    };
    buildLine(li);
    if (lines[li + 1]?.words.length) buildLine(li + 1);
    const N = buildNext(li + 1);
    buildNext(li + 2);
    layer.keepLines(li - 1, li + 2);

    // ── Previous line drifts up and dissolves; its words keep decaying, shedding ash.
    if (animate && li > 0 && lineAge < 0.45 && layer.has(`L${li - 1}.0.sung`)) {
      const prev = lines[li - 1];
      const k = easeOutCubic(lineAge / 0.45);
      const P = layoutLineCentered(ctx, prev, maxW, lineFont);
      const py = baseY - k * H * 0.08;
      for (const pw of placeWords(prev, P, W, t, -1, true)) {
        ctx.save();
        drawAsh(ctx, pw.cx + pw.pose.dx, py + pw.pose.dy, P.widths[pw.i], P.size, pw.age, pw.seed, cA);
        ctx.restore();
        ctx.save();
        applyPose(ctx, pw.cx, py, pw.pose);
        ctx.globalAlpha = pw.pose.alpha * (1 - k);
        layer.drawCentered(`L${li - 1}.${pw.i}.sung`, 0, 0);
        ctx.restore();
      }
    }

    // ── Current line: each word enters its own way and decays once sung.
    const intro = animate ? easeOutCubic(clamp01(lineAge / 0.35)) : 1;
    const y = baseY + (1 - intro) * H * 0.05;
    for (const pw of placeWords(line, L, W, t, activeIdx, animate)) {
      const ww = L.widths[pw.i];
      const p = pw.pose;
      const name = `L${li}.${pw.i}`;
      if (pw.state === "active") {
        // Hero word: random entrance, chromatic split, gradient fill with layered glow, progress sweep.
        ctx.save();
        applyPose(ctx, pw.cx, y, p);
        if (animate && p.split > 0) {
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = 0.55 * intro * p.alpha;
          layer.drawCentered(`${name}.ga`, -p.split, 0);
          layer.drawCentered(`${name}.gb`, p.split, 0);
          ctx.globalCompositeOperation = "source-over";
        }
        ctx.globalAlpha = intro * p.alpha;
        layer.drawCentered(`${name}.hero`, 0, 0);
        ctx.fillStyle = cC;
        ctx.fillRect(-ww / 2, L.size * 0.52, ww * pw.u, Math.max(2, L.size * 0.045));
        ctx.restore();
        continue;
      }
      if (pw.state === "sung" && animate) {
        ctx.save();
        drawAsh(ctx, pw.cx + p.dx, y + p.dy, ww, L.size, pw.age, pw.seed, cA);
        ctx.restore();
      }
      ctx.save();
      applyPose(ctx, pw.cx, y, p);
      ctx.globalAlpha = intro * p.alpha;
      layer.drawCentered(`${name}.${pw.state}`, 0, 0);
      ctx.restore();
    }

    // ── Next line, ghosted beneath.
    if (N) {
      ctx.globalAlpha = 0.55 * intro;
      layer.drawCentered(`N${li + 1}`, W / 2, baseY + L.size * 0.95);
    }
    ctx.restore();
    layer.report(true);
    return true;
  } catch {
    ctx.restore();
    // Wipe whatever this frame managed to draw before the canvas text goes on top.
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
    layer.report(false);
    return false;
  }
}
