// ═══════════════════════════════════════════════════════════════
//  PIM VR — the look
//  Shaders and baked textures for the stage. A headset renders every
//  frame twice at 72+ Hz, so there is no bloom pass here: glow is
//  painted into small textures and added on top, gloss is a matcap
//  lookup, and the only full-view shader (the sky) is a few gradients.
//  Every colour comes in from the song's cover.
// ═══════════════════════════════════════════════════════════════

import * as THREE from 'three';

// ── Baked textures ─────────────────────────────────────────────────────────

function bake(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d')!);
  const tex = new THREE.CanvasTexture(c);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Soft round glow with a hot core: sparks, stars, note halos. */
export function makeGlowTexture(): THREE.CanvasTexture {
  return bake(128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
}

/** Glow across the width, constant along the length: rails and the strike line. */
export function makeStripTexture(): THREE.CanvasTexture {
  return bake(128, 4, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 128, 0);
    for (let i = 0; i <= 16; i++) {
      const x = i / 16;
      const e = 1 - Math.abs(x - 0.5) * 2;
      g.addColorStop(x, `rgba(255,255,255,${Math.pow(e, 2.6).toFixed(3)})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 4);
  });
}

/** Hold ribbon cross-section: lit tube with bright rims and a centre line. */
export function makeHoldTexture(): THREE.CanvasTexture {
  return bake(128, 4, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 128, 0);
    const stops: [number, number][] = [[0, 0], [0.05, 0.25], [0.1, 1], [0.17, 0.5], [0.3, 0.34], [0.44, 0.42], [0.5, 0.95]];
    for (const [x, a] of stops) {
      g.addColorStop(x, `rgba(255,255,255,${a})`);
      if (x < 0.5) g.addColorStop(1 - x, `rgba(255,255,255,${a})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 4);
  });
}

/** Strike pad: a glowing frame with corner brackets, open in the middle. */
export function makePadTexture(): THREE.CanvasTexture {
  return bake(256, 192, (ctx) => {
    const fill = ctx.createRadialGradient(128, 96, 10, 128, 96, 130);
    fill.addColorStop(0, 'rgba(255,255,255,0.30)');
    fill.addColorStop(1, 'rgba(255,255,255,0.05)');
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(16, 16, 224, 160, 22);
    ctx.fill();
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = 14;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const x = 128 + sx * 112, y = 96 + sy * 80;
      ctx.beginPath();
      ctx.moveTo(x, y - sy * 40);
      ctx.lineTo(x, y - sy * 20);
      ctx.quadraticCurveTo(x, y, x - sx * 20, y);
      ctx.lineTo(x - sx * 44, y);
      ctx.stroke();
    }
  });
}

/** Light column over a clean hit: bright at the base, soft sides, gone by the top. */
export function makeBeamTexture(): THREE.CanvasTexture {
  return bake(64, 256, (ctx) => {
    const img = ctx.createImageData(64, 256);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
      const up = 1 - y / 255;
      const side = 1 - Math.abs(x / 63 - 0.5) * 2;
      const a = Math.pow(1 - up, 2.2) * (0.35 * Math.pow(side, 0.8) + 0.65 * Math.pow(side, 5));
      const i = (y * 64 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
    ctx.putImageData(img, 0, 0);
  });
}

/** Shockwave ring. */
export function makeRingTexture(): THREE.CanvasTexture {
  return bake(128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 36, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.62, 'rgba(255,255,255,0.35)');
    g.addColorStop(0.78, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
}

/** Lacquer lighting for the keys: a soft sky light from above and a crisp window highlight. */
export function makeLacquerMatcap(): THREE.CanvasTexture {
  return bake(256, 256, (ctx) => {
    const body = ctx.createLinearGradient(0, 0, 0, 256);
    body.addColorStop(0, '#f4f4f4');
    body.addColorStop(0.35, '#b4b4b4');
    body.addColorStop(0.7, '#5c5c5c');
    body.addColorStop(1, '#2a2a2a');
    ctx.fillStyle = body;
    ctx.fillRect(0, 0, 256, 256);
    const spot = ctx.createRadialGradient(100, 58, 4, 100, 58, 70);
    spot.addColorStop(0, 'rgba(255,255,255,1)');
    spot.addColorStop(0.4, 'rgba(255,255,255,0.55)');
    spot.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, 256, 256);
    const rim = ctx.createRadialGradient(128, 128, 96, 128, 128, 128);
    rim.addColorStop(0, 'rgba(255,255,255,0)');
    rim.addColorStop(1, 'rgba(255,255,255,0.5)');
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, 256, 256);
  });
}

// ── Shader materials ───────────────────────────────────────────────────────

/** Lanes: dark glass lit from its edges. Geometry carries `info` = (across 0..1, distance, lane). */
export function makeLaneMaterial(colors: THREE.Color[], bg: THREE.Color, far: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColors: { value: colors },
      uLevels: { value: new THREE.Vector3() },
      uBg: { value: bg },
      uFar: { value: far },
      uPulse: { value: 0 },
      uEnergy: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 info;
      uniform vec3 uColors[3];
      uniform vec3 uLevels;
      varying vec3 vColor;
      varying vec2 vUvD;
      varying float vLevel;
      void main() {
        int lane = int(info.z + 0.5);
        vColor = uColors[lane];
        vLevel = lane == 0 ? uLevels.x : lane == 1 ? uLevels.y : uLevels.z;
        vUvD = info.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uBg;
      uniform float uFar, uPulse, uEnergy;
      varying vec3 vColor;
      varying vec2 vUvD;
      varying float vLevel;
      void main() {
        float e = abs(vUvD.x - 0.5) * 2.0;
        float d = max(vUvD.y, 0.0);
        float edge = e * e * e * e;
        float guide = exp(-e * e * 320.0);
        float near = exp(-d * 0.16);
        vec3 col = vColor * (0.022 + 0.045 * near);
        col += vColor * edge * (0.14 + 0.2 * near + (0.06 + 0.14 * uEnergy) * uPulse);
        col += vColor * guide * 0.1;
        col += vColor * vLevel * exp(-d * 0.4) * (0.22 + 0.45 * edge);
        float fade = smoothstep(uFar * 0.45, uFar, d);
        gl_FragColor = vec4(mix(col, uBg, fade), 0.94 * (1.0 - fade));
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Sky: near-black overhead, a band of the cover's colours along the horizon ahead. */
export function makeSkyMaterial(bg: THREE.Color, a: THREE.Color, b: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uBg: { value: bg }, uA: { value: a }, uB: { value: b }, uPulse: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uBg, uA, uB;
      uniform float uPulse;
      varying vec3 vDir;
      void main() {
        vec3 v = normalize(vDir);
        float ahead = 0.5 - 0.5 * v.z;
        float h = abs(v.y + 0.02);
        float band = exp(-h * 6.0), line = exp(-h * 34.0);
        vec3 tint = mix(uA, uB, smoothstep(-0.7, 0.7, v.x));
        vec3 col = uBg * (0.55 + 0.45 * band);
        col += tint * ahead * ahead * (band * 0.05 + line * (0.15 + 0.05 * uPulse));
        // A little noise, or the dark gradients band visibly on a headset panel.
        col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 400.0;
        gl_FragColor = vec4(max(col, 0.0), 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
  });
}

/**
 * Floor grid at the real floor. It never scrolls: a still reference underfoot
 * is what keeps a moving highway comfortable in a headset.
 */
export function makeFloorMaterial(color: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: color } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec2 vP;
      void main() {
        vec2 w = fwidth(vP);
        vec2 g = abs(fract(vP - 0.5) - 0.5);
        vec2 l = (1.0 - smoothstep(vec2(0.0), w * 1.5 + 0.008, g)) * clamp(0.35 / max(w, vec2(1e-4)), 0.0, 1.0);
        float r = length(vP);
        float a = max(l.x, l.y) * exp(-r * 0.13) * 0.34 + exp(-r * 0.5) * 0.05;
        gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Poster sunburst behind the cover: slow curling rays in two of the cover's colours. */
export function makeRaysMaterial(a: THREE.Color, b: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uA: { value: a }, uB: { value: b }, uTime: { value: 0 }, uPulse: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uA, uB;
      uniform float uTime, uPulse;
      varying vec2 vP;
      void main() {
        float r = length(vP);
        float ang = atan(vP.y, vP.x) + sin(r * 5.0 - uTime * 0.12) * 0.22 + uTime * 0.015;
        float s = sin(ang * 14.0);
        float fw = 14.0 * 0.004 / max(r, 0.05) + 0.06;
        float ray = smoothstep(-fw, fw, s);
        float mask = smoothstep(1.0, 0.25, r);
        gl_FragColor = vec4(mix(uB * 0.35, uA, ray), mask * mask * (0.2 + 0.07 * uPulse));
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Display fonts have to be ready before text is baked into textures, or the fallback gets baked instead. */
export async function loadPanelFonts(): Promise<void> {
  if (!document.fonts?.load) return;
  const wanted = ['96px "Anton"', '600 32px "JetBrains Mono"'].map((f) => document.fonts.load(f).catch(() => []));
  await Promise.race([Promise.all(wanted), new Promise((r) => setTimeout(r, 2500))]);
}
