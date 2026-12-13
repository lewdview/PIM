// Poetic Lines, drawn with HTML-in-Canvas.
//
// Chrome's HTML-in-Canvas API (origin trial) lets a <canvas> draw its own child elements
// with ctx.drawElementImage(). Here the sung line, the hero word, its colour ghosts,
// every other word of the line and the next line are real styled HTML (CSS strokes, gradient
// fill, layered neon glow) living inside the Poetic Lines overlay canvas. The browser
// rasterises each element only when its text or styling changes (about once per sung word);
// every frame after that is a plain image blit, with the slam, drift and chromatic split
// done as canvas transforms and compositing on top.
//
// Everything here is optional. Browsers without the API, a missing origin-trial token, or
// any draw that throws all fall back to the canvas-text renderer in trackLyrics.ts.

/** Names of the API have changed between Chrome builds: probe, never sniff versions. */
type DrawElementImage = (el: Element, dx: number, dy: number, dw: number, dh: number, opts?: { preserveElementGeometry?: boolean }) => void;

// ── origin trial ─────────────────────────────────────────────────────────────

/**
 * The trial token for pim.th3scr1b3.art (register at Chrome's origin-trials page for
 * "HTML-in-Canvas"), set as VITE_HTML_IN_CANVAS_OT at build time. Chrome accepts a token
 * added from script, so the gameplay chunk adds it the first time it loads.
 */
let trialInjected = false;
function injectOriginTrial(): void {
  if (trialInjected || typeof document === "undefined") return;
  trialInjected = true;
  const token = (import.meta.env.VITE_HTML_IN_CANVAS_OT as string | undefined)?.trim();
  if (!token) return;
  const meta = document.createElement("meta");
  meta.httpEquiv = "origin-trial";
  meta.content = token;
  document.head.appendChild(meta);
}
injectOriginTrial();

// ── feature detection + switch ───────────────────────────────────────────────

let supportCache: boolean | null = null;
/** True when this browser can draw child elements into a 2D canvas. */
export function htmlInCanvasSupported(): boolean {
  if (supportCache !== null) return supportCache;
  supportCache = false;
  try {
    if (typeof window === "undefined" || typeof CanvasRenderingContext2D === "undefined") return false;
    const proto = CanvasRenderingContext2D.prototype as unknown as Record<string, unknown>;
    if (typeof proto.drawElementImage !== "function") return false;
    const probe = document.createElement("canvas") as HTMLCanvasElement & { content?: string };
    probe.setAttribute("content", "drawable");
    const markup = probe.content === "drawable" || "layoutSubtree" in HTMLCanvasElement.prototype;
    supportCache = markup;
  } catch {
    supportCache = false;
  }
  return supportCache;
}

const SWITCH_KEY = "pim-html-canvas-lyrics";
/**
 * On by default where supported. `?htmlcanvas=0` turns it off (remembered), `?htmlcanvas=1`
 * turns it back on; handy for A/B checks on the same machine.
 */
export function htmlLyricsWanted(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get("htmlcanvas");
    if (q === "0" || q === "off") localStorage.setItem(SWITCH_KEY, "off");
    else if (q === "1" || q === "on") localStorage.removeItem(SWITCH_KEY);
    return localStorage.getItem(SWITCH_KEY) !== "off";
  } catch {
    return true;
  }
}

// ── styles ───────────────────────────────────────────────────────────────────

const STYLE_ID = "pim-poetic-html-style";
// Sizes are set per element in px; --bw is the dark border stroke, --ow the thin outline.
// Each word's ::before carries the dark border so the fill/outline sits on top of it,
// matching the canvas renderer's stroke-then-fill.
const CSS = `
.pim-ph{position:absolute;left:0;top:0;margin:0;box-sizing:content-box;white-space:nowrap;
  font-family:Anton,Impact,"Arial Black",sans-serif;font-weight:400;line-height:1.2;
  text-transform:uppercase;letter-spacing:0;font-kerning:normal;pointer-events:none;contain:layout}
.pim-ph .w{display:inline-block;position:relative;isolation:isolate;text-align:center;vertical-align:top}
.pim-ph .w::before{content:attr(data-t);position:absolute;inset:0;z-index:-1;color:transparent;
  -webkit-text-stroke:var(--bw) var(--edge);text-align:center}
.pim-ph .sung{color:var(--cA);--edge:var(--eA);opacity:.92}
.pim-ph .todo{color:transparent;-webkit-text-stroke:var(--ow) var(--cB);--edge:var(--eB);opacity:.75}
.pim-ph-hero .w{--edge:var(--eB)}
.pim-ph-hero .w span{background:linear-gradient(180deg,#fff 18%,var(--cB) 62%,var(--cA) 92%);
  -webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent;
  filter:drop-shadow(0 0 .05em var(--cB)) drop-shadow(0 0 .16em var(--cB)) drop-shadow(0 0 .3em color-mix(in srgb,var(--cB) 55%,transparent))}
.pim-ph-ghost{color:var(--g)}
.pim-ph-next .w{color:var(--cC);--edge:var(--eC)}
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement("style");
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

// ── the layer ────────────────────────────────────────────────────────────────

/**
 * Parts are created on first use and named by the caller: "L<line>.<word>.<look>" for the
 * words of a line (look = todo | sung | hero | ga | gb) and "N<line>" for a ghosted next line.
 */
export type PoeticPart = string;
export type PartKind = "word" | "hero" | "ghost" | "next";
const KIND_CLASS: Record<PartKind, string> = {
  word: "pim-ph pim-ph-word",
  hero: "pim-ph pim-ph-hero",
  ghost: "pim-ph pim-ph-ghost",
  next: "pim-ph pim-ph-next",
};
const LINE_OF = /^[LN](\d+)/;

/** One word in a built element: its text, its box width and its look. */
export interface PhWord {
  text: string;
  width: number;
  cls?: "sung" | "todo" | "";
}

/** How a part is built: font size, gap between words, padding for glow, and the words. */
export interface PhSpec {
  size: number;
  spacing: number;
  pad: number;
  words: PhWord[];
  /** Extra CSS custom properties (colours, stroke widths). */
  vars: Record<string, string>;
  /** Wrap each word's text in an inner span (the hero uses it for its gradient). */
  inner?: boolean;
}

export interface PhBox {
  w: number;
  h: number;
  pad: number;
  /** Vertical nudge so the CSS line box centres like canvas textBaseline "middle". */
  dy: number;
}

// Anton's CSS line box sits its caps about 0.1em lower than canvas "middle" does.
const BASELINE_NUDGE = -0.1;

/** Consecutive throwing frames before the HTML path gives up for this song. */
const MAX_FAILS = 90;

export class PoeticHtmlLayer {
  private readonly canvas: HTMLCanvasElement;
  private readonly els = new Map<PoeticPart, HTMLElement>();
  private readonly keys = new Map<PoeticPart, string>();
  private readonly boxes = new Map<PoeticPart, PhBox>();
  private readonly draw: DrawElementImage;
  private kept = "";
  private fails = 0;
  private hadSuccess = false;
  disabled = false;

  constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
    this.canvas = canvas;
    ensureStyle();
    canvas.setAttribute("content", "drawable");
    canvas.setAttribute("layoutsubtree", "");
    const fn = (ctx as unknown as { drawElementImage: DrawElementImage }).drawElementImage;
    this.draw = fn.bind(ctx);
  }

  /** Rebuild a part's DOM only when `key` changes; returns its border-box size. */
  set(part: PoeticPart, key: string, build: () => PhSpec, kind: PartKind = part.endsWith(".hero") ? "hero" : "word"): PhBox {
    const old = this.boxes.get(part);
    if (old && this.keys.get(part) === key) return old;
    let el = this.els.get(part);
    if (!el) {
      el = document.createElement("div");
      el.className = KIND_CLASS[kind];
      el.setAttribute("drawable", "");
      el.setAttribute("aria-hidden", "true");
      this.canvas.appendChild(el);
      this.els.set(part, el);
    }
    const spec = build();
    const frag = document.createDocumentFragment();
    let contentW = 0;
    spec.words.forEach((w, i) => {
      const span = document.createElement("span");
      span.className = "w" + (w.cls ? " " + w.cls : "");
      span.dataset.t = w.text;
      span.style.width = `${w.width}px`;
      if (i < spec.words.length - 1) span.style.marginRight = `${spec.spacing}px`;
      if (spec.inner) {
        const inner = document.createElement("span");
        inner.textContent = w.text;
        span.appendChild(inner);
      } else {
        span.textContent = w.text;
      }
      frag.appendChild(span);
      contentW += w.width + (i < spec.words.length - 1 ? spec.spacing : 0);
    });
    el.replaceChildren(frag);
    const lineH = spec.size * 1.2;
    el.style.fontSize = `${spec.size}px`;
    el.style.width = `${contentW}px`;
    el.style.height = `${lineH}px`;
    el.style.padding = `${spec.pad}px`;
    for (const [k, v] of Object.entries(spec.vars)) el.style.setProperty(k, v);
    const box = { w: contentW + spec.pad * 2, h: lineH + spec.pad * 2, pad: spec.pad, dy: spec.size * BASELINE_NUDGE };
    this.keys.set(part, key);
    this.boxes.set(part, box);
    return box;
  }

  has(part: PoeticPart): boolean {
    return this.boxes.has(part);
  }

  /** Remove the elements of lines outside [from, to]; they will not be drawn again. */
  keepLines(from: number, to: number): void {
    const range = `${from}|${to}`;
    if (range === this.kept) return;
    this.kept = range;
    for (const [part, el] of this.els) {
      const m = LINE_OF.exec(part);
      if (!m) continue;
      const n = Number(m[1]);
      if (n >= from && n <= to) continue;
      el.remove();
      this.els.delete(part);
      this.keys.delete(part);
      this.boxes.delete(part);
    }
  }

  /** Draw a part with its border box centred on (cx, cy) in the current transform. */
  drawCentered(part: PoeticPart, cx: number, cy: number): void {
    const box = this.boxes.get(part);
    if (!box) return;
    this.draw(this.els.get(part)!, cx - box.w / 2, cy + box.dy - box.h / 2, box.w, box.h, { preserveElementGeometry: true });
  }

  /** Call after a frame drew fine or threw; too many throws in a row switch the layer off. */
  report(ok: boolean): void {
    if (ok) {
      this.fails = 0;
      this.hadSuccess = true;
      return;
    }
    // The first frames throw until the browser has a snapshot of each element: that is expected.
    if (++this.fails >= (this.hadSuccess ? MAX_FAILS : MAX_FAILS * 2)) {
      this.disabled = true;
      console.info("[PIM] HTML-in-Canvas lyrics switched off for this song; using canvas text.");
    }
  }

  dispose(): void {
    for (const el of this.els.values()) el.remove();
    this.els.clear();
    this.canvas.removeAttribute("content");
    this.canvas.removeAttribute("layoutsubtree");
  }
}
