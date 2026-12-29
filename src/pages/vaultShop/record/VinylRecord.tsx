/**
 * VinylRecord.tsx: the record itself. Drag to spin it, tap a groove to drop the needle there, or use the arrow keys.
 * The grooves are drawn once to a canvas and only the canvas turns, so spinning costs almost nothing.
 */
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { audioManager } from '../../../game/audio';
import type { Rarity } from '../../../utils/rarity';
import { LENGTHS, MONTHS, RARITY_INK, RIM, TAU, TURN, dayAt, daysIn, radiusAt, span, type SongPlays } from './recordData';

export interface RecordHandle { goTo: (day: number) => void }
export interface Glow { days: Set<number>; ink: string }

interface Props {
  gen: 0 | 1;
  owned: Map<number, Rarity>;
  plays: Map<number, SongPlays>;
  /** Newest day that's out on this side. */
  out: number;
  day: number;
  /** Written by hand around the middle. */
  etching: string;
  /** Songs a pack could add, lit up. */
  glow: Glow | null;
  /** How the needle's song reads out to a screen reader. */
  label: string;
  /** 0 to 1 through the song's groove while it plays, or null. */
  progress: number | null;
  /** Scratching strikes sparks while there are some to grab. */
  sparks: boolean;
  onDay: (day: number) => void;
  /** Whole turns scratched, in either direction. */
  onScratch: (turns: number) => void;
  onSpeed: (speed: number) => void;
}

const seeded = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
const calm = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The needle sits at three o'clock on wide screens and six o'clock on phones. */
const needleAngle = () => (matchMedia('(min-width: 1000px)').matches ? 0 : Math.PI / 2);

function band(ctx: CanvasRenderingContext2D, R: number, day: number, from: number, to: number) {
  const [a, b] = span(day), pad = 0.0012;
  ctx.beginPath();
  for (let i = 0; i <= 6; i++) { const t = a + pad + (b - a - pad * 2) * (i / 6), r = (radiusAt(t) - TURN * from) * R; ctx.lineTo(Math.cos(t * TAU) * r, Math.sin(t * TAU) * r); }
  for (let i = 6; i >= 0; i--) { const t = a + pad + (b - a - pad * 2) * (i / 6), r = (radiusAt(t) - TURN * to) * R; ctx.lineTo(Math.cos(t * TAU) * r, Math.sin(t * TAU) * r); }
  ctx.closePath();
}

function cut(cv: HTMLCanvasElement, gen: 0 | 1, owned: Map<number, Rarity>, plays: Map<number, SongPlays>, out: number) {
  const ctx = cv.getContext('2d')!, R = cv.width / 2, px = R / 450;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); ctx.translate(R, R);
  ctx.beginPath(); ctx.arc(0, 0, R * 0.997, 0, TAU); ctx.fillStyle = gen ? '#0b0730' : '#0d0a0a'; ctx.fill();
  if (gen) { // Splatter vinyl, thrown the same way every time.
    ctx.save(); ctx.clip();
    for (let i = 0; i < 260; i++) {
      const a = Math.floor(seeded(i) * 26) / 26 * TAU + (seeded(i + 90) - 0.5) * 0.16, r0 = (0.3 + seeded(i + 200) * 0.6) * R;
      const fat = (0.002 + seeded(i + 600) ** 4 * 0.03) * R, long = fat * (2 + seeded(i + 400) * 16);
      ctx.fillStyle = ['#ff1b5e', '#ff7a00', '#1673ff', '#ffe11c'][Math.floor(seeded(i + 800) * 4)]; ctx.globalAlpha = 0.62;
      ctx.save(); ctx.rotate(a); ctx.beginPath(); ctx.moveTo(r0 + long, fat); ctx.arc(r0 + long, 0, fat, Math.PI / 2, -Math.PI / 2, true); ctx.lineTo(r0, 0); ctx.closePath(); ctx.fill(); ctx.restore();
    }
    ctx.restore(); ctx.globalAlpha = 1;
  }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let day = 1; day <= 365; day++) {
    const [a, b] = span(day), has = owned.get(day), p = plays.get(day), isOut = day <= out;
    const deep = p ? 0.1 + 0.26 * Math.max(0, Math.min(1, (p.best - 40) / 60)) : 0;
    const waves = 7 + Math.floor(seeded(day) * 7), pad = (b - a) * 0.07;
    ctx.strokeStyle = has ? RARITY_INK[has] : isOut ? (p ? '#9a918b' : gen ? '#4a4380' : '#4d4543') : gen ? '#1f1a4a' : '#211c1b';
    ctx.lineWidth = (has ? 2.1 : 1.1) * px;
    for (const lane of deep ? [-0.13, 0.13] : [-0.24, 0, 0.24]) {
      ctx.beginPath();
      const n = deep ? 64 : 6;
      for (let i = 0; i <= n; i++) {
        const u = i / n, t = a + pad + (b - a - pad * 2) * u;
        const swell = Math.sin(u * Math.PI) ** 0.6 * (0.55 + 0.45 * Math.sin(u * 9 + day));
        const r = (radiusAt(t) - TURN * (0.5 + lane + (deep ? Math.sin(u * waves * TAU) * deep * swell : 0))) * R;
        ctx.lineTo(Math.cos(t * TAU) * r, Math.sin(t * TAU) * r);
      }
      ctx.stroke();
    }
  }
  if (cv.width >= 1100) { // Month names, cut in where each turn begins.
    ctx.fillStyle = '#fff'; ctx.font = `700 ${10.5 * px}px 'Space Grotesk', sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    MONTHS.forEach((name, m) => {
      const r = (radiusAt(m) - TURN * 0.5) * R, w = ctx.measureText(name.slice(0, 3)).width + 5 * px;
      ctx.save(); ctx.translate(r, 0); ctx.rotate(Math.PI / 2);
      ctx.fillStyle = gen ? '#0b0730' : '#0d0a0a'; ctx.fillRect(0, -TURN * R * 0.42, w, TURN * R * 0.84);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.fillText(name.slice(0, 3), 2 * px, 0); ctx.restore();
    });
  }
}

const VinylRecord = forwardRef<RecordHandle, Props>(function VinylRecord(props, ref) {
  const { gen, owned, plays, out, day, etching, glow, label, progress, sparks, onDay, onScratch, onSpeed } = props;
  const root = useRef<HTMLDivElement>(null), disc = useRef<HTMLDivElement>(null), base = useRef<HTMLCanvasElement>(null);
  const lit = useRef<HTMLCanvasElement>(null), needle = useRef<HTMLDivElement>(null), spray = useRef<HTMLCanvasElement>(null);
  const logo = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);
  const live = useRef(props); live.current = props;
  // t: where the needle is on the spiral. rot: how far the disc has turned on screen. logo: the label's own turn,
  // which matches the disc but always comes to rest upright when the needle drops.
  const s = useRef({ t: 0, rot: 0, logo: 0, v: 0, drag: false, moved: 0, last: 0, at: 0, seen: -1, raf: 0, ease: null as null | { from: number; to: number; r0: number; r1: number; t: number; start: number; ms: number; l0: number; l1: number }, bits: [] as { x: number; y: number; vx: number; vy: number; life: number }[], noise: null as null | { gain: GainNode; f: BiquadFilterNode; ctx: AudioContext } });

  const draw = useCallback((r = radiusAt(s.current.t) - TURN / 2) => {
    const el = root.current; if (!el || !disc.current || !needle.current) return;
    const R = el.clientWidth / 2, a = needleAngle();
    disc.current.style.transform = `rotate(${s.current.rot}rad)`;
    if (logo.current) logo.current.style.transform = `rotate(${s.current.logo}rad)`;
    needle.current.style.transform = a === 0 ? `translate(${r * R}px, 0)` : `translate(0, ${r * R}px)`;
  }, []);

  const report = useCallback(() => {
    const d = dayAt(s.current.t);
    if (d === s.current.seen) return;
    s.current.seen = d; live.current.onDay(d);
  }, []);

  const loop = useCallback((now: number) => {
    const k = s.current; k.raf = 0; const dt = Math.min(0.05, (now - k.at) / 1000 || 0.016); k.at = now;
    let again = false;
    if (k.ease) {
      const e = k.ease, u = Math.min(1, (now - e.start) / e.ms), q = 1 - (1 - u) ** 4;
      k.rot = e.from + (e.to - e.from) * q; k.logo = e.l0 + (e.l1 - e.l0) * q; draw(e.r0 + (e.r1 - e.r0) * q);
      live.current.onSpeed(Math.abs(e.to - e.from) * 4 * (1 - u) ** 3 / (e.ms / 1000));
      if (u >= 1) { k.t = e.t; k.ease = null; report(); draw(); } else again = true;
    } else if (!k.drag && Math.abs(k.v) > 0.02) {
      k.rot += k.v * dt; k.logo += k.v * dt; k.t = (((k.t - (k.v * dt) / TAU) % 12) + 12) % 12; k.v *= Math.exp(-dt * 2.1);
      live.current.onSpeed(Math.abs(k.v)); report(); draw(); again = true;
      if (Math.abs(k.v) <= 0.02) { k.v = 0; live.current.onSpeed(0); }
    }
    const c = spray.current?.getContext('2d');
    if (c && k.bits.length) {
      const W = spray.current!.width; c.clearRect(0, 0, W, W); c.lineCap = 'round';
      k.bits = k.bits.filter((b) => (b.life -= dt * 1.7) > 0);
      for (const b of k.bits) {
        b.vy += 900 * dt; b.x += b.vx * dt; b.y += b.vy * dt;
        c.strokeStyle = b.life > 0.6 ? '#fff' : '#ffd21f'; c.globalAlpha = Math.min(1, b.life * 1.8); c.lineWidth = 5.5 * b.life + 1;
        c.beginPath(); c.moveTo(b.x, b.y); c.lineTo(b.x - b.vx * 0.032, b.y - b.vy * 0.032); c.stroke();
      }
      c.globalAlpha = 1; if (!k.bits.length) c.clearRect(0, 0, W, W); again = true;
    }
    if (k.noise) k.noise.gain.gain.setTargetAtTime(k.drag && now - k.last < 70 ? Math.min(0.05, Math.abs(k.v) * 0.008) : 0, k.noise.ctx.currentTime, 0.02);
    if (again || k.drag) k.raf = requestAnimationFrame(loop);
  }, [draw, report]);
  const wake = useCallback(() => { if (!s.current.raf) { s.current.at = performance.now(); s.current.raf = requestAnimationFrame(loop); } }, [loop]);

  const goTo = useCallback((d: number, extra = 0) => {
    const k = s.current, [a, b] = span(d), t = (a + b) / 2, want = needleAngle() - t * TAU;
    const to = k.rot + ((((want - k.rot) % TAU) + TAU * 1.5) % TAU) - Math.PI + extra * TAU;
    k.v = 0;
    if (calm()) { k.rot = to; k.logo = 0; k.t = t; draw(); report(); return; }
    k.ease = { from: k.rot, to, r0: radiusAt(k.t) - TURN / 2, r1: radiusAt(t) - TURN / 2, t, start: performance.now(), ms: extra ? 2200 : 850, l0: k.logo, l1: Math.round((k.logo + to - k.rot) / TAU) * TAU };
    wake();
  }, [draw, report, wake]);
  useImperativeHandle(ref, () => ({ goTo }), [goTo]);

  // First look: the record spins up and the needle lands on today's song.
  const start = useRef(day);
  useEffect(() => { s.current.t = 0; goTo(start.current, calm() ? 0 : -2); return () => { cancelAnimationFrame(s.current.raf); s.current.raf = 0; s.current.noise?.ctx.close().catch(() => {}); s.current.noise = null; }; }, [goTo]);

  useEffect(() => {
    const el = root.current!; const ro = new ResizeObserver(() => { setSize(el.clientWidth); if (!s.current.ease) { s.current.rot = needleAngle() - s.current.t * TAU; draw(); } });
    ro.observe(el); return () => ro.disconnect();
  }, [draw]);

  useEffect(() => {
    if (!size || !base.current) return;
    const cv = base.current; cv.width = cv.height = Math.min(1900, Math.round(size * Math.min(2, devicePixelRatio || 1)));
    cut(cv, gen, owned, plays, out);
  }, [size, gen, owned, plays, out]);

  useEffect(() => {
    if (!size || !lit.current || !glow) return;
    const cv = lit.current; cv.width = cv.height = Math.min(1300, Math.round(size * Math.min(1.5, devicePixelRatio || 1)));
    const ctx = cv.getContext('2d')!, R = cv.width / 2; ctx.translate(R, R); ctx.fillStyle = glow.ink;
    // A pack that could add nearly anything gets a thinner light, so the record still shows through.
    const [from, to] = glow.days.size > 250 ? [0.36, 0.64] : [0.1, 0.9];
    for (const d of glow.days) { band(ctx, R, d, from, to); ctx.fill(); }
  }, [size, glow]);

  // While a song plays, the needle travels through its groove.
  useEffect(() => {
    const k = s.current; if (progress === null || k.drag || k.ease || Math.abs(k.v) > 0.02 || calm()) return;
    const [a, b] = span(day); k.t = a + (b - a) * (0.04 + 0.92 * Math.min(1, progress)); k.rot = needleAngle() - k.t * TAU; draw();
  }, [progress, day, draw]);

  const polar = (e: React.PointerEvent) => { const b = root.current!.getBoundingClientRect(), x = e.clientX - b.left - b.width / 2, y = e.clientY - b.top - b.height / 2; return { a: Math.atan2(y, x), r: Math.hypot(x, y) / (b.width / 2) }; };

  const strike = () => {
    const el = root.current!, cv = spray.current!; if (cv.width !== el.clientWidth) cv.width = cv.height = el.clientWidth;
    const R = el.clientWidth / 2, a = needleAngle(), r = (radiusAt(s.current.t) - TURN / 2) * R, dir = Math.sign(s.current.v) || 1;
    for (let i = 0; i < 9 && s.current.bits.length < 320; i++) {
      const sp = 260 + Math.random() * 860, spread = (Math.random() - 0.5) * 1.1, ang = a + (dir * Math.PI) / 2 + spread;
      s.current.bits.push({ x: R + Math.cos(a) * r, y: R + Math.sin(a) * r, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.5 + Math.random() * 0.5 });
    }
  };

  const scratchSound = () => {
    if (s.current.noise) return;
    const vol = parseFloat(localStorage.getItem('opt_sfxVolume') ?? '0.8'); if (!(vol > 0)) return;
    try {
      const ctx = new AudioContext(), buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), gain = ctx.createGain(); src.buffer = buf; src.loop = true; f.type = 'bandpass'; f.Q.value = 1.4; gain.gain.value = 0;
      src.connect(f).connect(gain).connect(ctx.destination); src.start(); s.current.noise = { gain, f, ctx };
    } catch { /* no audio, no scratch */ }
  };

  const down = (e: React.PointerEvent) => {
    if (e.button) return; const p = polar(e); if (p.r > 1) return;
    e.currentTarget.setPointerCapture(e.pointerId); scratchSound();
    Object.assign(s.current, { drag: true, moved: 0, v: 0, ease: null, last: performance.now(), px: p.a }); wake();
  };
  const move = (e: React.PointerEvent) => {
    const k = s.current as typeof s.current & { px: number }; if (!k.drag) return;
    const p = polar(e); let d = p.a - k.px; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; k.px = p.a;
    const now = performance.now(), dt = Math.max(0.004, (now - k.last) / 1000); k.last = now;
    k.moved += Math.abs(d) * p.r * root.current!.clientWidth / 2; if (k.moved < 7) return;
    k.rot += d; k.logo += d; k.t = (((k.t - d / TAU) % 12) + 12) % 12; k.v = k.v * 0.6 + (d / dt) * 0.4;
    if (k.noise) k.noise.f.frequency.value = 500 + Math.min(4200, Math.abs(k.v) * 420);
    live.current.onSpeed(Math.abs(k.v)); live.current.onScratch(Math.abs(d) / TAU); if (sparks) strike();
    report(); draw();
  };
  const up = (e: React.PointerEvent) => {
    const k = s.current; if (!k.drag) return; k.drag = false;
    if (k.moved < 7) {
      const p = polar(e); if (p.r > RIM || p.r < radiusAt(12)) return;
      const u = ((((p.a - k.rot) / TAU) % 1) + 1) % 1, m = Math.max(0, Math.min(11, Math.floor((RIM - p.r) / TURN - u)));
      audioManager.playSfx('tap_nav', 0.25); goTo(Math.min(daysIn(m)[Math.min(LENGTHS[m] - 1, Math.floor(u * LENGTHS[m]))], 365)); return;
    }
    if (performance.now() - k.last > 90) k.v = 0; k.v = Math.max(-14, Math.min(14, k.v)); if (!k.v) live.current.onSpeed(0); wake();
  };
  const keys = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 30, PageDown: -30 }[e.key];
    const to = e.key === 'Home' ? 1 : e.key === 'End' ? out : step ? ((day - 1 + step + 365) % 365) + 1 : 0;
    if (to) { e.preventDefault(); goTo(to); }
  };

  const etch = useMemo(() => etching.slice(0, 215), [etching]);
  return (
    <div className="rec-disc" ref={root} role="slider" tabIndex={0} aria-label="Your record. Turn it to choose a song" aria-valuemin={1} aria-valuemax={365} aria-valuenow={day} aria-valuetext={label}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={keys}>
      <div className="rec-turn" ref={disc}>
        <canvas ref={base} />
        <canvas ref={lit} className="rec-lit" data-on={!!glow || undefined} />
        <svg viewBox="-500 -500 1000 1000" aria-hidden>
          <defs><path id="rec-e1" d="M0,-184a184,184 0 1,1 -0.1,0" /><path id="rec-e2" d="M0,-157a157,157 0 1,1 -0.1,0" /></defs>
          <text className="rec-etch"><textPath href="#rec-e1">{etch.slice(0, 116)}</textPath></text>
          <text className="rec-etch"><textPath href="#rec-e2">{etch.slice(116)}</textPath></text>
        </svg>
      </div>
      <div className="rec-label" ref={logo}><img src="/data/record/pim-plate.webp" alt="" draggable={false} /></div>
      <div className="rec-shine" aria-hidden />
      <div className="rec-rail" aria-hidden />
      <div className="rec-needle" ref={needle} aria-hidden><i /></div>
      <canvas className="rec-spray" ref={spray} aria-hidden />
    </div>
  );
});
export default memo(VinylRecord);
