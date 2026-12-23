// Slash-to-rip geometry. The player drags a finger (or the mouse) across the
// pack; the cut opens where they have been and its edge follows the shape of
// their stroke, pulled into a band around the pack's tear line so the result
// still reads as a torn seam rather than a scribble.

/** A point on the pack, in percent of its width / height. */
export interface SlashPoint { x: number; y: number }

export interface SlashCut {
  /** Jagged tear edge across the whole pack, as [x%, y%] pairs from left to right. */
  edge: Array<[number, number]>;
  /** Range of the pack's width the stroke has crossed so far, in %. */
  from: number;
  to: number;
  /** Which way the player slashed: 1 = left to right, -1 = right to left. */
  dir: 1 | -1;
  /** 0..1 share of the width that is cut. */
  progress: number;
  /** Tear line this cut was built around, in % from the top. */
  tearY: number;
}

const SAMPLES = 28;
/** How much of the finger's vertical wobble the seam keeps. */
const FOLLOW = 0.4;

function jag(i: number): number {
  return (i % 2 === 0 ? -0.75 : 0.75) + Math.sin(i * 1.7) * 0.5;
}

/** Height of the stroke at x, interpolated between the recorded points. */
function strokeYAt(sorted: SlashPoint[], x: number): number | null {
  if (!sorted.length) return null;
  if (x <= sorted[0].x) return sorted[0].y;
  if (x >= sorted[sorted.length - 1].x) return sorted[sorted.length - 1].y;
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (x <= b.x) {
      const t = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x);
      return a.y + (b.y - a.y) * t;
    }
  }
  return null;
}

/**
 * Builds the cut from the points the finger has crossed.
 * `band` is how far (in % of the pack height) the seam may wander off the tear line.
 */
export function buildSlashCut(
  points: SlashPoint[],
  opts: { tearY: number; band: number; from: number; to: number; dir: 1 | -1 },
): SlashCut {
  const { tearY, band, from, to, dir } = opts;
  const inside = points.filter((p) => p.x >= -2 && p.x <= 102);
  const sorted = [...inside].sort((a, b) => a.x - b.x);
  // The seam keeps the stroke's shape relative to where the finger first landed.
  const y0 = inside.length ? inside[0].y : tearY;

  const edge: Array<[number, number]> = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const x = (i / SAMPLES) * 100;
    const sy = strokeYAt(sorted, Math.min(Math.max(x, from), to));
    const drift = sy === null ? 0 : Math.max(-band, Math.min(band, (sy - y0) * FOLLOW));
    edge.push([x, tearY + drift + jag(i)]);
  }
  const progress = Math.max(0, Math.min(1, (to - from) / 100));
  return { edge, from, to, dir, progress, tearY };
}

/** A straight jagged cut along the tear line, used for keyboard opening. */
export function defaultSlashCut(tearY: number, dir: 1 | -1 = 1): SlashCut {
  return buildSlashCut([], { tearY, band: 0, from: 0, to: 100, dir });
}

const pt = ([x, y]: [number, number]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`;

/** Clip for the strip above the cut. */
export function stripClip(cut: SlashCut): string {
  const [l, r] = [cut.edge[0], cut.edge[cut.edge.length - 1]];
  return `polygon(-20% -5%, 120% -5%, 120% ${r[1].toFixed(2)}%, ${[...cut.edge].reverse().map(pt).join(', ')}, -20% ${l[1].toFixed(2)}%)`;
}

/** Clip for the pack body below the cut. Runs wide so thick packs keep their sides. */
export function bodyClip(cut: SlashCut): string {
  const [l, r] = [cut.edge[0], cut.edge[cut.edge.length - 1]];
  return `polygon(-20% ${l[1].toFixed(2)}%, ${cut.edge.map(pt).join(', ')}, 120% ${r[1].toFixed(2)}%, 120% 115%, -20% 115%)`;
}

/** SVG path (viewBox 0 0 100 100) of the seam over the part that has been cut. */
export function seamPath(cut: SlashCut): string {
  const pts = cut.edge.filter(([x]) => x >= cut.from - 0.01 && x <= cut.to + 0.01);
  const head = cut.edge.find(([x]) => x >= cut.from) ?? cut.edge[0];
  const all = pts.length ? pts : [head];
  return all.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
}

/** Height of the seam at x, for placing sparks and the glow. */
export function seamYAt(cut: SlashCut, x: number): number {
  const i = Math.max(0, Math.min(cut.edge.length - 1, Math.round((x / 100) * (cut.edge.length - 1))));
  return cut.edge[i][1];
}
