// @ts-nocheck
// Every sound in the room is made here, so nothing has to load. The songs are the only recordings.
let level = 0.8;
/** Follows the player's sound settings: 0 is off. */
export const volume = (v) => { level = v; if (out) out.gain.value = v; };
let ac, out, noise, crackle, crackleGain, preview, stopAt = 0;
export const wake = () => {
  if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
  const X = window.AudioContext || window.webkitAudioContext; if (!X) return;
  ac = new X(); out = ac.createGain(); out.gain.value = level; out.connect(ac.destination);
  noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const c = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), e = c.getChannelData(0); let g = 0; for (let i = 0; i < e.length; i++) { if (Math.random() < 0.0016) g = Math.random(); g *= 0.993; e[i] = (Math.random() * 2 - 1) * (g * 0.95 + 0.05); }
  const s = ac.createBufferSource(); s.buffer = c; s.loop = true; crackle = ac.createBiquadFilter(); crackle.type = 'bandpass'; crackle.frequency.value = 1800; crackle.Q.value = 0.6; crackleGain = ac.createGain(); crackleGain.gain.value = 0; s.connect(crackle).connect(crackleGain).connect(out); s.start();
};
const tone = (type, f0, f1, dur, vol, at = 0) => { if (!ac) return; const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.02); };
const hiss = (freq, q, dur, vol, at = 0) => { if (!ac) return; const t = ac.currentTime + at, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(f).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + dur); };
export const paper = (v, hz = 1800) => { if (ac) { crackleGain.gain.setTargetAtTime(v * 0.6, ac.currentTime, 0.02); crackle.frequency.setTargetAtTime(hz, ac.currentTime, 0.05); } };
export const snap = (v = 0.6) => { tone('sine', 260 * v + 90, 60, 0.09, 0.35 * v); hiss(3200, 0.8, 0.07, 0.35 * v); };
export const flick = () => hiss(4200, 1.2, 0.05, 0.22);
export const thud = () => { tone('sine', 120, 42, 0.28, 0.6); hiss(500, 0.7, 0.12, 0.3); };
export const beat = (at = 0) => { tone('sine', 78, 40, 0.16, 0.7, at); tone('sine', 70, 38, 0.18, 0.5, at + 0.14); };
export const motor = (dur = 0.7) => { tone('sawtooth', 70, 110, dur, 0.06); hiss(900, 3, dur, 0.1); };
export const clunk = () => { tone('square', 95, 50, 0.08, 0.25); hiss(1400, 1.5, 0.06, 0.5); };
export const key = (i) => { const f = [261.6, 329.6, 392][i]; tone('triangle', f, f, 0.7, 0.3); tone('sine', f * 2, f * 2, 0.5, 0.1); };
export const flap = () => hiss(2600 + Math.random() * 900, 4, 0.018, 0.12);
export const win = (tier) => { const n = tier > 3 ? [523, 659, 784, 1047, 1319, 1568] : tier > 2 ? [523, 659, 784, 1047] : [587, 784, 988]; n.forEach((f, i) => { tone('triangle', f, f, 0.5, 0.22, i * 0.07); tone('sine', f * 2, f * 2, 0.7, 0.07, i * 0.07); }); if (tier > 2) thud(); };
export const spark = (i) => { const f = 1300 + Math.random() * 1400; tone('sine', f, f * 1.02, 0.35, 0.05, i * 0.05); };
export const swell = (dur) => { tone('sawtooth', 50, 220, dur, 0.12); hiss(700, 0.5, dur, 0.02); };
/** A card's own song, for as long as its rarity allows. */
export const play = (src, seconds, from) => { stop(); if (!src || !level) return; const a = preview = new Audio(src); a.volume = 0.7; a.preload = 'auto'; a.onloadedmetadata = () => { a.currentTime = Math.min(a.duration * 0.5, from); }; a.play().catch(() => {}); stopAt = seconds ? performance.now() + seconds * 1000 : Infinity; };
export const stop = () => { if (!preview) return; const a = preview; preview = null; const f = setInterval(() => { a.volume = Math.max(0, a.volume - 0.08); if (a.volume <= 0) { clearInterval(f); a.pause(); a.removeAttribute('src'); } }, 30); };
export const close = () => { stop(); ac?.close().catch(() => {}); ac = null; };
export const tick = () => { if (preview && performance.now() > stopAt) stop(); };
