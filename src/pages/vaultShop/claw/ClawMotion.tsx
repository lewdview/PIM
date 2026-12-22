import { useEffect, useRef, type RefObject } from 'react';
import { useAnimationFrame, useReducedMotion, type MotionValue } from 'framer-motion';

const LEAF_GAP = 27;
const LEAVES = 40;

/**
 * The lily's vine. It bows behind the swing like a real stem, and leaves unfurl as it pays out.
 * It also writes --lag (degrees) on its parent, or on `lagRef`, so the flower can trail along.
 */
export function Vine({ x, height, lagRef }: { x: MotionValue<number>; height: () => number; lagRef?: RefObject<HTMLElement | null> }) {
  const ref = useRef<SVGSVGElement>(null);
  const still = useReducedMotion();
  const s = useRef({ x: NaN, bend: 0, vel: 0, drawn: '' });

  useAnimationFrame((_, delta) => {
    const svg = ref.current;
    if (!svg) return;
    const st = s.current, dt = Math.min(0.04, delta / 1000) || 0.016, now = x.get(), h = Math.max(1, height());
    if (!still) {
      const speed = Number.isNaN(st.x) ? 0 : (now - st.x) / dt;
      const pull = Math.max(-34, Math.min(34, -speed * 0.075));
      st.vel += ((pull - st.bend) * 95 - st.vel * 8) * dt;
      st.bend += st.vel * dt;
    }
    st.x = now;
    const key = `${h.toFixed(1)}/${st.bend.toFixed(1)}`;
    if (key === st.drawn) return;
    st.drawn = key;

    // Waves and leaves are measured from the flower up, so they travel with the vine.
    const reach = Math.min(1, h / 130);
    const at = (d: number) => {
      const q = 1 - d / h;
      return st.bend * reach * Math.sin(Math.PI * q) + 5 * Math.sin(d / 9) * Math.min(1, d / 14);
    };
    let path = `M${at(0).toFixed(1)} ${h.toFixed(1)}`;
    for (let d = 5; d < h; d += 5) path += `L${at(d).toFixed(1)} ${(h - d).toFixed(1)}`;
    path += `L${at(h).toFixed(1)} 0`;
    svg.querySelectorAll('.vine-stem').forEach(p => p.setAttribute('d', path));
    svg.querySelectorAll('.vine-leaf').forEach((leaf, i) => {
      const d = 13 + (i % LEAVES) * LEAF_GAP, y = h - d;
      const grow = Math.max(0, Math.min(1, y / 34));
      const side = i % 2 ? 1 : -1;
      const turn = side * (1 - grow) * -50 + st.bend * 0.7;
      leaf.setAttribute('transform', `translate(${at(d).toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)}) scale(${(side * grow).toFixed(2)} ${grow.toFixed(2)})`);
    });
    (lagRef?.current ?? svg.parentElement)?.style.setProperty('--lag', st.bend.toFixed(1));
  });

  const leaves = (cls: string) => Array.from({ length: LEAVES }, (_, i) => (
    <path key={i} className={`vine-leaf ${cls}`} transform="scale(0)" d="M0 0C10 0 17 -7 17 -17C7 -17 0 -10 0 0Z" />
  ));
  return (
    <svg ref={ref} className="vine" width="1" height="1" aria-hidden>
      <path className="vine-stem vine-ink" />
      {leaves('vine-ink')}
      <path className="vine-stem vine-green" />
      {leaves('vine-green')}
    </svg>
  );
}

/**
 * Peacock sleeves inside `root` keep an eye on the claw. `claw` returns its position in px from
 * root's top left. Sleeve positions are measured again whenever `layout` changes.
 */
export function useWatchers(root: RefObject<HTMLElement | null>, claw: () => { x: number; y: number }, layout: string) {
  const still = useReducedMotion();
  const eyes = useRef<{ el: Element; x: number; y: number; lx: number; ly: number }[]>([]);

  useEffect(() => {
    const measure = () => {
      const box = root.current?.getBoundingClientRect();
      if (!box) return;
      eyes.current = Array.from(root.current!.querySelectorAll('.sleeve-pupil')).map(el => {
        const r = el.getBoundingClientRect();
        return { el, x: r.x + r.width / 2 - box.x, y: r.y + r.height / 2 - box.y, lx: 0, ly: 0 };
      });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [root, layout]);

  useAnimationFrame((_, delta) => {
    if (still || !eyes.current.length) return;
    const c = claw(), ease = 1 - Math.exp(-delta / 90);
    for (const e of eyes.current) {
      const dx = c.x - e.x, dy = c.y - e.y, d = Math.hypot(dx, dy) || 1;
      const lx = e.lx + ((dx / d) * 6.5 - e.lx) * ease, ly = e.ly + ((dy / d) * 7.5 - e.ly) * ease;
      if (Math.abs(lx - e.lx) + Math.abs(ly - e.ly) < 0.02) continue;
      e.lx = lx; e.ly = ly;
      e.el.setAttribute('transform', `translate(${lx.toFixed(2)} ${ly.toFixed(2)})`);
    }
  });
}

/** Petals puffed out of the horn once it has swallowed the pack. */
export function HornPuff() {
  return (
    <svg viewBox="0 0 200 200" className="horn-puff" aria-hidden>
      <g transform="translate(100 100)">
      {Array.from({ length: 9 }, (_, i) => (
        <g key={i} className="puff-ray" style={{ ['--a' as string]: `${-72 + i * 18}deg`, ['--d' as string]: `${(i * 5 % 9) * 22}ms`, ['--r' as string]: `${58 + (i * 7 % 4) * 12}px` }}>
          <path className={i % 2 ? 'puff-heart' : 'puff-petal'} d="M0 0C-9 -9 -9 -22 0 -32C9 -22 9 -9 0 0Z" />
        </g>
      ))}
      </g>
    </svg>
  );
}

/** The flower that opens behind a won pack. */
export function WinBloom({ open }: { open: boolean }) {
  const ring = (n: number, turn: number, cls: string, d: string, base: number) => (
    <g className={cls}>
      {Array.from({ length: n }, (_, i) => (
        <g key={i} transform={`rotate(${turn + (i * 360) / n})`}>
          <g className="bloom-petal" style={{ transitionDelay: `${base + i * 26}ms` }}>
            <path d={d} />
            <path className="bloom-vein" d="M0 -50V-128M-9 -56C-19 -80 -18 -100 -12 -116M9 -56C19 -80 18 -100 12 -116" />
          </g>
        </g>
      ))}
    </g>
  );
  return (
    <svg viewBox="0 0 400 400" className={`bloom${open ? ' is-open' : ''}`} aria-hidden>
      <g className="bloom-spin"><g transform="translate(200 200)">
        {ring(9, 20, 'bloom-back', 'M0 0C-46 -62 -48 -138 0 -192C48 -138 46 -62 0 0Z', 120)}
        {ring(9, 0, 'bloom-front', 'M0 0C-40 -46 -42 -104 0 -152C42 -104 40 -46 0 0Z', 0)}
      </g></g>
    </svg>
  );
}
