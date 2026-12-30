/**
 * The front of a Shard card: the song's art broken into ten pieces and joined with gold.
 * It's only ever earned, by collecting ten shards, and numbered in the order players finish it.
 */
import { useId, type ReactNode } from 'react';
import './ShardCardFront.css';

type P = [number, number];
// Ten pieces on a 100 × 116 plate. Shared corners, so the seams line up.
const A: P = [38, 26], B: P = [66, 18], C: P = [58, 49], D: P = [23, 56], E: P = [81, 54], F: P = [41, 78], G: P = [71, 82], H: P = [19, 87];
const PIECES: P[][] = [
  [[0, 0], [46, 0], A, [0, 32]], [[46, 0], [100, 0], [100, 15], B, A], [[100, 15], [100, 50], E, B], [B, E, C, A], [A, C, D, [0, 32]],
  [[0, 32], D, H, [0, 83]], [D, C, F, H], [C, E, G, F], [E, [100, 50], [100, 116], [77, 116], G], [H, F, G, [77, 116], [0, 116], [0, 83]],
];
const SHADE = [0, .16, 0, .1, .2, .06, 0, .14, .04, .18];

/** Small, repeatable wobble, so a break looks broken and every card's cracks are its own. */
const wobble = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return (x - Math.floor(x) - .5) * 2; };

function seams(day: number): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of PIECES) piece.forEach((a, i) => {
    const b = piece[(i + 1) % piece.length];
    const edge = (k: 0 | 1, v: number) => a[k] === v && b[k] === v;
    if (edge(0, 0) || edge(0, 100) || edge(1, 0) || edge(1, 116)) return;
    const [p, q] = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? [a, b] : [b, a];
    const id = `${p}|${q}`;
    if (seen.has(id)) return;
    seen.add(id);
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len];
    const mids = [.22, .41, .63, .82].map((t, j) => {
      const w = wobble(day * 7 + out.length * 13 + j) * 1.7;
      return `L${(p[0] + (q[0] - p[0]) * t + n[0] * w).toFixed(1)} ${(p[1] + (q[1] - p[1]) * t + n[1] * w).toFixed(1)}`;
    });
    out.push(`M${p[0]} ${p[1]}${mids.join('')}L${q[0]} ${q[1]}`);
  });
  return out.join('');
}

export default function ShardCardFront({ title, day, coverUrl, edition, children }: { title: string; day: number; coverUrl: string; edition?: number; children?: ReactNode }) {
  const gold = useId();
  const d = seams(day);
  // Four ways to hold the plate, so neighbours in a collection don't share a crack.
  const flip = `${day % 2 ? 'translate(100 0) scale(-1 1)' : ''} ${day % 4 > 1 ? 'translate(0 116) scale(1 -1)' : ''}`.trim();
  return (
    <div className="shard-card">
      <div className="art">
        {coverUrl && <img src={coverUrl} alt={title} loading="lazy" />}
        <svg viewBox="0 0 100 116" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={gold} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#fff1b0" /><stop offset=".3" stopColor="#e0a526" /><stop offset=".55" stopColor="#ffe48a" /><stop offset=".8" stopColor="#b87a12" /><stop offset="1" stopColor="#ffe9a3" />
            </linearGradient>
          </defs>
          <g transform={flip || undefined}>
            {PIECES.map((p, i) => <polygon key={i} points={p.map((v) => v.join(',')).join(' ')} fill="#000" opacity={SHADE[i]} />)}
            <path d={d} fill="none" stroke="#2a1600" strokeOpacity=".75" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
            <path d={d} fill="none" stroke={`url(#${gold})`} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
            <path d={d} fill="none" stroke="#fffbe6" strokeOpacity=".8" strokeWidth=".35" transform="translate(-.25 -.35)" />
          </g>
        </svg>
      </div>
      <div className="plate">
        <b>{title}</b>
        <span>Shard card{edition ? ` No. ${edition}` : ''}</span>
        {children}
      </div>
    </div>
  );
}
