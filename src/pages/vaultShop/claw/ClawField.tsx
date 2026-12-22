import { useEffect, useRef, type RefObject } from 'react';
import { INK, type ClawInks } from './clawInks';

/**
 * The living poster behind the claw: petal-shaped rings that spread from the claw like sound.
 *
 * Every ring is centred on where the claw *was* a moment ago, so a swing travels outward
 * through the pattern. New inks print ring by ring from the claw, and pulse() sends a shock
 * through the lines. One WebGL2 pass; without WebGL2 the flat ring ink shows instead.
 */
export interface ClawFieldHandle { pulse: (strength?: number) => void }

const HIST = 32;         // stored claw positions, newest first
const HIST_STEP = 0.032; // seconds between them
const REACH = 900;       // px from the claw to the oldest entry
const MAX_LEAN = 0.45 * REACH / (HIST - 1);

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 res; uniform float px, t, wipe, pr, ps;
uniform vec2 hist[${HIST}];
uniform vec3 a0, b0, a1, b1, ink;
out vec4 o;
vec2 at(float r){
  float f = clamp(r / ${REACH}. * float(${HIST - 1}), 0., float(${HIST - 1}));
  int i = int(f);
  return mix(hist[i], hist[min(i + 1, ${HIST - 1})], fract(f));
}
void main(){
  vec2 p = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y) / px;
  vec2 d = p - hist[0];
  for (int i = 0; i < 7; i++) d = p - at(length(d));
  float r = length(d), g = atan(d.y, d.x);
  // Petal lobes that lean as they travel out, so the rings curl like hair in a poster.
  float grow = smoothstep(20., 420., r);
  float lobes = .13 * sin(g * 5. + r * .0065 - t * .22) + .05 * sin(g * 8. - r * .004 + t * .31);
  float q = r * (1. + lobes * grow);
  float k = log(1. + q / 120.) * 5.2;
  k += ps * exp(-pow((r - pr) / 90., 2.)) * .55;
  float m = k - t * .16;
  float w = max(fwidth(k), 1e-4);
  float ring = floor(m), s = m - ring;
  bool fresh = ring + t * .16 < wipe;
  bool odd = mod(ring, 2.) > .5;
  vec3 c = fresh ? (odd ? b1 : a1) : (odd ? b0 : a0);
  // Ink contour: swells and thins around the ring like a brush line.
  float e = min(s, 1. - s) / w;
  float lw = 1.1 + 2.1 * smoothstep(-.3, 1., sin(g * 5. + r * .0065 - t * .22 + 1.2)) * (.4 + grow);
  // A fine second line rides inside every other ring.
  float e2 = abs(s - .26) / w;
  float line = max(1. - smoothstep(lw - .7, lw + .7, e), odd ? .8 * (1. - smoothstep(.2, 1.4, e2)) : 0.);
  o = vec4(mix(c, ink, line), 1.);
}`;

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

export default function ClawField({ inks, center, handle, paused = false }: {
  inks: ClawInks;
  /** Ring centre in px from the canvas's top left. Read every frame. */
  center: () => { x: number; y: number };
  handle?: RefObject<ClawFieldHandle | null>;
  paused?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ inks, center, paused });
  live.current = { inks, center, paused };
  const wake = useRef<() => void>(() => {});

  useEffect(() => {
    const cv = canvasRef.current!;
    const gl = cv.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
    if (!gl) return;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(prog, 0, 'p');
    gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const loc = { res: u('res'), px: u('px'), t: u('t'), wipe: u('wipe'), pr: u('pr'), ps: u('ps'), hist: u('hist'), a0: u('a0'), b0: u('b0'), a1: u('a1'), b1: u('b1') };
    gl.uniform3fv(u('ink'), rgb(INK));

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hist = new Float32Array(HIST * 2), smooth = new Float32Array(HIST * 2);
    let seeded = false, raf = 0, last = 0, t = 0, acc = 0, visible = true;
    let from = live.current.inks, to = from, wipe = 99, pr = 0, ps = 0;
    if (handle) handle.current = { pulse: (s = 1) => { if (!still) { pr = 0; ps = s; } } };

    const resize = () => {
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      cv.width = Math.max(1, Math.round(cv.clientWidth * dpr));
      cv.height = Math.max(1, Math.round(cv.clientHeight * dpr));
      gl.viewport(0, 0, cv.width, cv.height);
      gl.uniform2f(loc.res, cv.width, cv.height);
      gl.uniform1f(loc.px, dpr);
    };
    const draw = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, (now - (last || now)) / 1000);
      last = now;
      const c = still ? { x: cv.clientWidth / 2, y: cv.clientHeight * 0.36 } : live.current.center();
      if (!seeded || still) { for (let i = 0; i < HIST; i++) { hist[i * 2] = c.x; hist[i * 2 + 1] = c.y; } seeded = true; }
      if (!still) {
        t += dt; acc += dt;
        while (acc > HIST_STEP) { hist.copyWithin(2, 0, HIST * 2 - 2); acc -= HIST_STEP; }
        hist[0] = c.x; hist[1] = c.y;
        // Stored entries age between shifts; resample to exact steps so the rings glide.
        const f = acc / HIST_STEP;
        smooth[0] = c.x; smooth[1] = c.y;
        for (let i = 2; i < HIST * 2; i++) smooth[i] = hist[i] * f + hist[Math.min(i + 2, HIST * 2 - 2 + (i & 1))] * (1 - f);
      } else smooth.set(hist);
      // A fast claw could outrun its own ripples and tear the pattern. Each ring's centre may only
      // sit so far from the one inside it, which keeps the shader's lookup converging.
      for (let i = 2; i < HIST * 2; i += 2) {
        const dx = smooth[i] - smooth[i - 2], dy = smooth[i + 1] - smooth[i - 1];
        const k = Math.min(1, MAX_LEAN / (Math.hypot(dx, dy) || 1));
        smooth[i] = smooth[i - 2] + dx * k; smooth[i + 1] = smooth[i - 1] + dy * k;
      }
      if (live.current.inks !== to) { from = wipe > 8 ? to : from; to = live.current.inks; wipe = still ? 99 : 0; }
      wipe = Math.min(99, wipe + dt * 9);
      pr += dt * 760; ps *= Math.exp(-dt * 1.7);
      gl.uniform2fv(loc.hist, smooth);
      gl.uniform1f(loc.t, t); gl.uniform1f(loc.wipe, wipe);
      gl.uniform1f(loc.pr, pr); gl.uniform1f(loc.ps, ps);
      gl.uniform3fv(loc.a0, rgb(from.a)); gl.uniform3fv(loc.b0, rgb(from.b));
      gl.uniform3fv(loc.a1, rgb(to.a)); gl.uniform3fv(loc.b1, rgb(to.b));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!still) next();
    };
    const next = () => { if (!raf && visible && !live.current.paused) raf = requestAnimationFrame(draw); };
    wake.current = () => { last = 0; next(); };

    const ro = new ResizeObserver(() => { resize(); wake.current(); });
    ro.observe(cv);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) wake.current(); });
    io.observe(cv);
    resize(); next();
    return () => {
      cancelAnimationFrame(raf); raf = 1; ro.disconnect(); io.disconnect();
      wake.current = () => {};
      if (handle) handle.current = null;
    };
  }, [handle]);

  // Paused or reduced-motion canvases still repaint once when the inks change.
  useEffect(() => { wake.current(); }, [inks, paused]);

  return <canvas ref={canvasRef} className="claw-field" aria-hidden />;
}
