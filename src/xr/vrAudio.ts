// ═══════════════════════════════════════════════════════════════
//  PIM VR — song clock
//  Decodes the whole track into an AudioBuffer and reads time off the
//  AudioContext clock, which runs at sample accuracy and keeps going
//  while the headset reprojects frames. The player's calibrated
//  offset (opt_audioOffset, ms) is applied the same way the flat game
//  applies it.
// ═══════════════════════════════════════════════════════════════

import { getCandidateAudioUrls } from '../game/api';
import { REWIND_TRACKS, startRewindClip } from '../game/audio';

const LANE_FREQS = [392, 523.25, 659.25]; // G4 C5 E5: a bright triad for hit ticks

export class SongClock {
  readonly ctx: AudioContext;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private music: GainNode;
  private sfx: GainNode;
  private startAt = 0;
  private offsetSec = 0;
  private playing = false;
  private rewindClips: AudioBuffer[] = [];
  private nextClip = 0;
  onEnded: (() => void) | null = null;

  constructor() {
    const Ctor: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctor({ latencyHint: 'interactive' });
    this.music = this.ctx.createGain();
    this.music.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.gain.value = 0.5;
    this.sfx.connect(this.ctx.destination);
    const stored = parseFloat(localStorage.getItem('opt_audioOffset') ?? '0');
    this.offsetSec = Number.isFinite(stored) ? stored / 1000 : 0;
  }

  get duration(): number {
    return this.buffer?.duration ?? 0;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Fetch and decode the song; tries each mirror getCandidateAudioUrls knows. */
  async load(url: string, day?: number, onProgress?: (pct: number) => void): Promise<void> {
    const candidates = getCandidateAudioUrls(url, day);
    let lastErr: unknown = null;
    for (const candidate of candidates) {
      try {
        const res = await fetch(candidate);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get('content-length')) || 0;
        let bytes: ArrayBuffer;
        if (res.body && total > 0 && onProgress) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            got += value.length;
            onProgress(Math.min(99, (got / total) * 100));
          }
          const all = new Uint8Array(got);
          let o = 0;
          for (const c of chunks) { all.set(c, o); o += c.length; }
          bytes = all.buffer;
        } else {
          bytes = await res.arrayBuffer();
        }
        this.buffer = await this.ctx.decodeAudioData(bytes);
        onProgress?.(100);
        void this.loadRewindClips();
        return;
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(`Could not load the song audio (${String(lastErr)})`);
  }

  /** The flat game's rewind sounds. Three are enough for a run's three rewinds. */
  private async loadRewindClips(): Promise<void> {
    if (this.rewindClips.length) return;
    const from = Math.floor(Math.random() * REWIND_TRACKS.length);
    for (let i = 0; i < 3; i++) {
      try {
        const res = await fetch(`/audio/sfx/${REWIND_TRACKS[(from + i) % REWIND_TRACKS.length]}.wav`);
        if (res.ok) this.rewindClips.push(await this.ctx.decodeAudioData(await res.arrayBuffer()));
      } catch { /* the synth whine stands in */ }
    }
  }

  /** Start the track `leadIn` seconds from now; song time is negative until then. */
  async start(leadIn: number): Promise<void> {
    if (!this.buffer) throw new Error('Song not loaded');
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.stopSource();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.music);
    this.startAt = this.ctx.currentTime + leadIn;
    src.start(this.startAt);
    src.onended = () => {
      if (this.source === src) {
        this.playing = false;
        this.onEnded?.();
      }
    };
    this.source = src;
    this.playing = true;
  }

  /** Song time in seconds, corrected for output latency and the player's offset. */
  now(): number {
    if (!this.playing && !this.source) return -1;
    return this.ctx.currentTime - this.startAt - this.lag;
  }

  /** How far what's heard runs behind the buffer: output latency plus the player's offset. */
  get lag(): number {
    const latency = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency || this.ctx.baseLatency || 0;
    return latency + this.offsetSec;
  }

  /** Jump the song to `songTime` and keep playing from there. */
  async seek(songTime: number): Promise<void> {
    if (!this.buffer) return;
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.stopSource();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.music);
    // Buffer position p is heard at startAt + p (plus latency, which now() takes off), as from start().
    this.startAt = this.ctx.currentTime - songTime;
    const from = Math.max(0, songTime);
    src.start(this.ctx.currentTime + Math.max(0, -songTime), from);
    src.onended = () => {
      if (this.source === src) {
        this.playing = false;
        this.onEnded?.();
      }
    };
    this.source = src;
    this.playing = true;
  }

  /** Stop the music where it is (the rewind runs with the music off). */
  hush(): void {
    this.stopSource();
    this.playing = true; // the clock keeps counting from startAt until seek()
  }

  /** The rewind clips, or until one has loaded a tape spinning backwards: a falling whine over hiss. */
  rewindSound(seconds: number): void {
    if (this.rewindClips.length) {
      startRewindClip(this.ctx, this.rewindClips[this.nextClip++ % this.rewindClips.length], this.sfx, seconds, 0.8, 1);
      return;
    }
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(900, t0);
    osc.frequency.exponentialRampToValueAtTime(140, t0 + seconds);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
    const noise = this.ctx.createBufferSource();
    const buf = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * seconds), this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.5;
    noise.buffer = buf;
    const ng = this.ctx.createGain();
    ng.gain.value = 0.05;
    osc.connect(g).connect(this.sfx);
    noise.connect(ng).connect(this.sfx);
    osc.start(t0);
    osc.stop(t0 + seconds);
    noise.start(t0);
  }

  /** A rising chime: a strike healed. */
  healSound(): void {
    const t0 = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      const at = t0 + i * 0.07;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.16, at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
      osc.connect(g).connect(this.sfx);
      osc.start(at);
      osc.stop(at + 0.4);
    });
  }

  pause(): void {
    if (this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Short pitched blip on a hit; brighter for better judgments. */
  tick(lane: number, strength: number): void {
    if (this.ctx.state !== 'running') return;
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = LANE_FREQS[lane] ?? 523.25;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.18 * strength, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
    osc.connect(g).connect(this.sfx);
    osc.start(t0);
    osc.stop(t0 + 0.1);
  }

  private stopSource(): void {
    if (this.source) {
      this.source.onended = null;
      try { this.source.stop(); } catch { /* already stopped */ }
      this.source.disconnect();
      this.source = null;
    }
    this.playing = false;
  }

  stop(): void {
    this.stopSource();
  }

  dispose(): void {
    this.stopSource();
    void this.ctx.close();
  }
}
