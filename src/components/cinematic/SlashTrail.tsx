import { useEffect, useRef } from 'react';

// The blade trail that follows the finger / mouse during slash-to-rip:
// a tapered, glowing streak that burns off behind the pointer, plus sparks
// thrown from the cut while it is crossing the pack.

export interface TrailPoint { x: number; y: number; t: number; onPack: boolean }

interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; hue: number }

const TRAIL_MS = 220;
const MAX_SPARKS = 140;

interface Props {
  /** Pointer positions in CSS px relative to the overlay, newest last. Written by the parent. */
  pointsRef: React.MutableRefObject<TrailPoint[]>;
  accent: string;
  /** Run the draw loop only while the pack is on screen. */
  running: boolean;
  zIndex?: number;
}

export default function SlashTrail({ pointsRef, accent, running, zIndex = 60 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!running) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let raf = 0;
    let dirty = false;
    let lastSeen = 0; // timestamp of the newest point already used for sparks
    const sparks: Spark[] = [];
    let w = 0;
    let h = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = canvas.getBoundingClientRect();
      w = r.width;
      h = r.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let prev = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(48, now - prev) / 1000;
      prev = now;
      const pts = pointsRef.current;
      // Trim the tail of the streak
      while (pts.length && now - pts[0].t > TRAIL_MS) pts.shift();

      // Sparks off new points that crossed the pack
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i];
        if (p.t <= lastSeen || !p.onPack) continue;
        const q = pts[i - 1];
        const dx = p.x - q.x;
        const dy = p.y - q.y;
        const speed = Math.hypot(dx, dy);
        const n = Math.min(4, Math.floor(speed / 9));
        for (let k = 0; k < n && sparks.length < MAX_SPARKS; k++) {
          const dirX = speed ? dx / speed : 0;
          const side = Math.random() < 0.5 ? -1 : 1;
          sparks.push({
            x: p.x, y: p.y,
            vx: dirX * (60 + Math.random() * 140) + (Math.random() - 0.5) * 80,
            vy: side * (40 + Math.random() * 150) - 60,
            life: 0, max: 0.35 + Math.random() * 0.35,
            hue: Math.random(),
          });
        }
      }
      if (pts.length) lastSeen = pts[pts.length - 1].t;

      if (!pts.length && !sparks.length) {
        if (dirty) { ctx.clearRect(0, 0, w, h); dirty = false; }
        raf = requestAnimationFrame(frame);
        return;
      }

      ctx.clearRect(0, 0, w, h);
      dirty = true;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Streak: segments get thicker and brighter toward the pointer
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const age = 1 - (now - b.t) / TRAIL_MS; // 1 = fresh
          if (age <= 0) continue;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          if (pass === 0) {
            ctx.strokeStyle = accent;
            ctx.globalAlpha = 0.55 * age;
            ctx.lineWidth = 2 + 12 * age;
            ctx.shadowColor = accent;
            ctx.shadowBlur = 18;
          } else {
            ctx.strokeStyle = '#ffffff';
            ctx.globalAlpha = 0.95 * age;
            ctx.lineWidth = 1 + 3.5 * age;
            ctx.shadowBlur = 0;
          }
          ctx.stroke();
        }
      }

      // Blade tip
      const tip = pts[pts.length - 1];
      if (tip && now - tip.t < 90) {
        const g = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, 22);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(0.35, accent);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = 0.8;
        ctx.shadowBlur = 0;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 22, 0, Math.PI * 2);
        ctx.fill();
      }

      // Sparks
      ctx.shadowBlur = 0;
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life += dt;
        if (s.life >= s.max) { sparks.splice(i, 1); continue; }
        s.vy += 520 * dt;
        s.vx *= 0.96;
        const ox = s.x;
        const oy = s.y;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const k = 1 - s.life / s.max;
        ctx.globalAlpha = k;
        ctx.strokeStyle = s.hue < 0.55 ? '#fff6d8' : accent;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      ctx.clearRect(0, 0, w, h);
    };
  }, [running, accent, pointsRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex }}
    />
  );
}
