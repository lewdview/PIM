// ═══════════════════════════════════════════════════════════════
//  /vr and /vr/:songId — PIM in a headset (WebXR prototype)
//  Same songs, Chart Master charts, timing windows, cover-art colours
//  and Poetic Lines as the flat game. On a Quest or Vision Pro the
//  "Enter VR" button starts an immersive session; anywhere else the
//  same scene plays on screen as a preview.
//
//  Rewards are deliberately not wired in: VR strikes are a different
//  skill from taps, so the 98% reward threshold needs its own tuning
//  before VR runs can earn packs.
// ═══════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import * as THREE from 'three';
import { getSongById, isSongTimeLocked, loadCatalog, type GameSong } from '../game/api';
import { loadLyricsForDay, type TimedLine } from './GamePlay/trackLyrics';
import { approachTime } from './GamePlay/geometry';
import { extractPalette, getFallbackPalette, type ExtractedPalette } from '../utils/extractPalette';
import { VREngine } from '../xr/vrEngine';
import { VRStage } from '../xr/vrScene';
import { LAUNCH, RIDE_MODES, type RideMode } from '../xr/vrRide';
import { selectSongArchetype } from './GamePlay/archetypes';
import { getStageStarts } from './GamePlay/stageTimeline';
import { VRInput } from '../xr/vrInput';
import { SongClock } from '../xr/vrAudio';
import { loadPanelFonts } from '../xr/vrLook';
import { drawHud, drawLyricLine, drawResults } from '../xr/vrText';

type Phase = 'loading' | 'ready' | 'playing' | 'results' | 'error';

const LEAD_IN = LAUNCH;
const RIDE_KEY = 'pim_vr_ride';
const RIDE_NOTES: Record<RideMode, string> = {
  smooth: 'Gentle curves and hills, horizon stays level.',
  rush: 'Bigger drops and leaning turns. Never upside down.',
  coaster: 'Steep drops, banked turns and barrel rolls. Not for a first time in VR.',
};
const bestKey = (id: string) => `pim_vr_best_${id}`;

// ── Colour: cover palette → neon lane colours ──────────────────────────────

function neon(hex: string, lightness = 0.6): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl, THREE.SRGBColorSpace);
  return new THREE.Color().setHSL(hsl.h, Math.max(0.72, hsl.s), lightness, THREE.SRGBColorSpace);
}

function laneColorsFrom(p: ExtractedPalette): [string, string, string] {
  const picks = [p.dominant, p.accent, p.secondary, ...p.colors].map((c) => neon(c.hex));
  const out: THREE.Color[] = [];
  const hueOf = (c: THREE.Color) => { const h = { h: 0, s: 0, l: 0 }; c.getHSL(h, THREE.SRGBColorSpace); return h.h; };
  for (const c of picks) {
    if (out.length === 3) break;
    const h = hueOf(c);
    if (out.every((o) => { const d = Math.abs(hueOf(o) - h); return Math.min(d, 1 - d) > 0.07; })) out.push(c);
  }
  // Monochrome covers: fan the hue out so the three lanes still read apart.
  while (out.length < 3) {
    const base = out[0] ?? new THREE.Color('#7cf9ff');
    out.push(new THREE.Color().setHSL((hueOf(base) + out.length * 0.18) % 1, 0.8, 0.6, THREE.SRGBColorSpace));
  }
  return out.map((c) => `#${c.getHexString(THREE.SRGBColorSpace)}`) as [string, string, string];
}

function backgroundFrom(p: ExtractedPalette): string {
  const c = new THREE.Color(p.dark.hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl, THREE.SRGBColorSpace);
  return `#${new THREE.Color().setHSL(hsl.h, Math.min(0.55, hsl.s), 0.045, THREE.SRGBColorSpace).getHexString(THREE.SRGBColorSpace)}`;
}

function currentLine(lines: TimedLine[], t: number): { line: TimedLine | null; idx: number } {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    // A line lingers briefly after its last word, but never over the next line.
    const until = Math.min(l.end + 0.3, lines[i + 1]?.start ?? Infinity);
    if (t >= l.start - 0.35 && t < until) return { line: l, idx: i };
    if (l.start - 0.35 > t) break;
  }
  return { line: null, idx: -1 };
}

// ── Picker (/vr) ───────────────────────────────────────────────────────────

function VRSongPicker() {
  const [songs, setSongs] = useState<GameSong[] | null>(null);
  const [q, setQ] = useState('');
  const [xrOk, setXrOk] = useState<boolean | null>(null);

  useEffect(() => {
    loadCatalog().then((all) => setSongs(all.filter((s) => !isSongTimeLocked(s)))).catch(() => setSongs([]));
    if (navigator.xr) navigator.xr.isSessionSupported('immersive-vr').then(setXrOk).catch(() => setXrOk(false));
    else setXrOk(false);
  }, []);

  const shown = useMemo(() => {
    if (!songs) return [];
    const needle = q.trim().toLowerCase();
    const list = needle ? songs.filter((s) => s.title.toLowerCase().includes(needle) || String(s.day) === needle) : songs;
    return [...list].reverse();
  }, [songs, q]);

  return (
    <div className="min-h-screen bg-[#05050a] text-white px-4 py-10">
      <div className="max-w-3xl mx-auto">
        <p className="font-mono text-xs tracking-[0.3em] text-cyan-300/70">PIM · TH3V4ULT</p>
        <h1 className="text-4xl md:text-5xl font-black tracking-tight mt-2">VR MODE <span className="text-cyan-300 text-lg align-top font-mono">PROTOTYPE</span></h1>
        <p className="text-white/60 mt-3 max-w-xl">
          Ride the song. The notes are already out there on the track, and you travel to them. Strike them with the mallets, or put the controllers down and use your bare hands, and slash swipe notes the way their arrow points.
        </p>
        <p className="mt-3 font-mono text-xs text-white/50">
          {xrOk === null ? 'Checking for a headset…' : xrOk ? 'Headset detected: pick a song and press Enter VR.' : 'No headset here. Songs play as an on-screen preview (A S D keys or tap). Open pim.th3scr1b3.art/vr in the Quest browser for VR.'}
        </p>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search songs or day number"
          className="mt-6 w-full bg-white/5 border border-white/15 rounded-lg px-4 py-3 outline-none focus:border-cyan-300/70"
        />
        <div className="mt-4 grid gap-2">
          {!songs && <p className="text-white/50 font-mono text-sm">Loading catalog…</p>}
          {shown.map((s) => (
            <Link key={s.id} href={`/vr/${s.id}`} className="flex items-center gap-3 p-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 hover:border-cyan-300/40 transition-colors">
              {s.coverArt ? <img src={s.coverArt} alt="" loading="lazy" className="w-12 h-12 rounded object-cover" /> : <div className="w-12 h-12 rounded bg-white/10" />}
              <div className="min-w-0 flex-1">
                <div className="font-bold truncate">{s.title}</div>
                <div className="font-mono text-xs text-white/45">DAY {s.day} · {s.bpm} BPM · LV {s.difficultyLevel}</div>
              </div>
              <span className="font-mono text-xs text-cyan-300/80 pr-2">PLAY ›</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Game (/vr/:songId) ─────────────────────────────────────────────────────

function VRGame({ songId }: { songId: string }) {
  const [, setLocation] = useLocation();
  const hostRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [loadPct, setLoadPct] = useState(0);
  const [song, setSong] = useState<GameSong | null>(null);
  const [xrOk, setXrOk] = useState(false);
  const [inXR, setInXR] = useState(false);
  const [ride, setRide] = useState<RideMode>(() => RIDE_MODES.find((m) => m === localStorage.getItem(RIDE_KEY)) ?? 'smooth');
  const [summary, setSummary] = useState<{ score: number; accuracy: number; maxCombo: number; best: number; isNewBest: boolean } | null>(null);

  // Long-lived objects live in one ref so the frame loop never sees stale React state.
  const g = useRef<{
    renderer?: THREE.WebGLRenderer;
    stage?: VRStage;
    input?: VRInput;
    clock?: SongClock;
    engine?: VREngine;
    lines: TimedLine[];
    song?: GameSong;
    phase: Phase;
    placePending: boolean;
    lastFrame: number;
    /** Frames and seconds drawn in the headset this run. */
    xrFrames: number;
    xrSeconds: number;
    /** Sum and count of strike timing errors this run, to tune tracking delay from real play. */
    errSum: number;
    errCount: number;
    resultsAt: number;
    hudKey: string;
    lyricKey: string;
    accent: string;
    lyricColors: { sung: string; current: string; upcoming: string };
  }>({ lines: [], phase: 'loading', placePending: false, lastFrame: 0, xrFrames: 0, xrSeconds: 0, errSum: 0, errCount: 0, resultsAt: 0, hudKey: '', lyricKey: '', accent: '#7cf9ff', lyricColors: { sung: '#ffffff', current: '#7cf9ff', upcoming: 'rgba(255,255,255,0.45)' } });

  const setPhaseBoth = useCallback((p: Phase) => {
    g.current.phase = p;
    setPhase(p);
  }, []);

  // ── Load song, chart, lyrics, colours and audio; build the scene ─────────
  useEffect(() => {
    let cancelled = false;
    const st = g.current;
    navigator.xr?.isSessionSupported('immersive-vr').then((ok) => !cancelled && setXrOk(ok)).catch(() => {});

    (async () => {
      try {
        const s = await getSongById(songId);
        if (!s) throw new Error('Song not found');
        if (isSongTimeLocked(s)) throw new Error('This song is not out yet');
        if (!s.notes || s.notes.length < 10) throw new Error('No chart for this song yet');
        if (!s.audioUrl) throw new Error('This song has no audio');

        const clock = new SongClock();
        st.clock = clock;
        const [palette, lines] = await Promise.all([
          s.coverArt ? extractPalette(s.coverArt).catch(() => getFallbackPalette()) : Promise.resolve(getFallbackPalette()),
          s.day ? loadLyricsForDay(s.day).catch(() => [] as TimedLine[]) : Promise.resolve([] as TimedLine[]),
          clock.load(s.audioUrl, s.day, (p) => !cancelled && setLoadPct(Math.round(p))),
          loadPanelFonts(),
        ]);
        if (cancelled) return;

        const lanes = laneColorsFrom(palette);
        const accent = `#${neon(palette.accent.hex, 0.66).getHexString(THREE.SRGBColorSpace)}`;
        st.accent = accent;
        st.lyricColors = { sung: lanes[0], current: accent, upcoming: 'rgba(255,255,255,0.5)' };
        st.lines = lines;
        st.song = s;

        const host = hostRef.current!;
        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(host.clientWidth, host.clientHeight);
        renderer.xr.enabled = true;
        renderer.xr.setReferenceSpaceType('local-floor');
        renderer.xr.setFoveation(1);
        host.appendChild(renderer.domElement);
        renderer.domElement.style.touchAction = 'none';

        const engine = new VREngine(s.notes, s.difficultyLevel || 5, s.timingProfile);
        const stage = new VRStage({
          laneColors: lanes,
          accent,
          background: backgroundFrom(palette),
          coverUrl: s.coverArt,
          mode: ride,
          bpm: s.bpm,
          archetype: selectSongArchetype(s),
          stageStarts: getStageStarts(s),
          end: engine.lastNoteEnd,
          seed: s.id,
          approach: approachTime(s.difficultyLevel || 5),
        });
        const input = new VRInput(renderer, stage, renderer.domElement);
        st.renderer = renderer;
        st.stage = stage;
        st.input = input;
        st.engine = engine;
        placeFlat();

        setSong(s);
        setPhaseBoth('ready');
        renderer.setAnimationLoop(frame);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhaseBoth('error');
      }
    })();

    const onResize = () => {
      const r = st.renderer, h = hostRef.current;
      if (!r || !h || r.xr.isPresenting) return;
      r.setSize(h.clientWidth, h.clientHeight);
      if (st.stage) { st.stage.flatCamera.aspect = h.clientWidth / h.clientHeight; st.stage.flatCamera.updateProjectionMatrix(); }
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelled = true;
      window.removeEventListener('resize', onResize);
      const r = st.renderer;
      r?.setAnimationLoop(null);
      void r?.xr.getSession()?.end().catch(() => {});
      st.input?.dispose();
      st.stage?.dispose();
      st.clock?.dispose();
      r?.dispose();
      r?.domElement.remove();
      st.renderer = st.stage = st.input = st.clock = st.engine = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId]);

  useEffect(() => {
    localStorage.setItem(RIDE_KEY, ride);
    g.current.stage?.setMode(ride);
  }, [ride]);

  // ── Placement ────────────────────────────────────────────────────────────
  function placeFlat() {
    const st = g.current;
    if (!st.stage || !hostRef.current) return;
    st.stage.stage.position.set(0, 1.0, -0.6);
    st.stage.stage.rotation.set(0, 0, 0);
    const cam = st.stage.flatCamera;
    cam.aspect = hostRef.current.clientWidth / Math.max(1, hostRef.current.clientHeight);
    cam.position.set(0, 1.72, 0.75);
    cam.lookAt(0, 1.05, -4);
    cam.updateProjectionMatrix();
  }

  /** Put the hit line just below chest height, ~0.6 m ahead of where the player faces. */
  function placeInFrontOfHead() {
    const st = g.current;
    const r = st.renderer, stage = st.stage;
    if (!r || !stage) return false;
    const cam = r.xr.getCamera();
    const head = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    if (head.y < 0.4) return false; // no pose yet
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(cam.matrixWorld));
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    stage.stage.position.set(head.x + fwd.x * 0.6, head.y - 0.55, head.z + fwd.z * 0.6);
    stage.stage.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
    return true;
  }

  // ── Run control ──────────────────────────────────────────────────────────
  const startRun = useCallback(async () => {
    const st = g.current;
    if (!st.song || !st.stage || !st.clock) return;
    st.engine = new VREngine(st.song.notes, st.song.difficultyLevel || 5, st.song.timingProfile);
    st.stage.reset();
    st.stage.results.mesh.visible = false;
    st.stage.lyrics.mesh.visible = true;
    st.hudKey = st.lyricKey = '';
    st.xrFrames = st.xrSeconds = st.errSum = st.errCount = 0;
    setSummary(null);
    await st.clock.start(LEAD_IN);
    setPhaseBoth('playing');
  }, [setPhaseBoth]);

  const finishRun = useCallback(() => {
    const st = g.current;
    const e = st.engine, stage = st.stage, s = st.song;
    if (!e || !stage || !s || st.phase !== 'playing') return;
    const score = e.stats.score;
    const prev = Number(localStorage.getItem(bestKey(s.id)) || 0);
    const isNewBest = score > prev;
    if (isNewBest) localStorage.setItem(bestKey(s.id), String(score));
    const best = Math.max(prev, score);
    const inXr = !!st.renderer?.xr.isPresenting;
    st.resultsAt = performance.now();
    const avg = Math.round((st.errSum / Math.max(1, st.errCount)) * 1000);
    const stats = `${Math.round(st.xrFrames / Math.max(1, st.xrSeconds))} FPS  ·  ${Math.abs(avg)} MS ${avg < 0 ? 'EARLY' : 'LATE'}`;
    const menu = st.input?.usingHands ? 'PINCH: PLAY AGAIN  ·  PINCH BOTH, HOLD: EXIT' : 'TRIGGER: PLAY AGAIN  ·  GRIP: EXIT VR';
    drawResults(stage.results, {
      title: s.title,
      score,
      accuracy: e.finalAccuracy,
      maxCombo: e.stats.maxCombo,
      perfectPlus: e.stats.perfectPlus,
      perfects: e.stats.perfects,
      goods: e.stats.goods,
      misses: e.stats.misses,
      best,
      isNewBest,
      accent: st.accent,
      footer: inXr ? `${menu}\n${stats}` : 'R: PLAY AGAIN  ·  ESC: BACK',
    });
    stage.results.mesh.visible = true;
    stage.lyrics.mesh.visible = false;
    setSummary({ score, accuracy: e.finalAccuracy, maxCombo: e.stats.maxCombo, best, isNewBest });
    setPhaseBoth('results');
  }, [setPhaseBoth]);

  const enterVR = useCallback(async () => {
    const st = g.current;
    const r = st.renderer;
    if (!r || !navigator.xr) return;
    try {
      // Resume audio inside the click so the headset browser allows playback.
      await st.clock?.ctx.resume();
      const session = await navigator.xr.requestSession('immersive-vr', {
        optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
      });
      session.addEventListener('end', () => {
        setInXR(false);
        st.clock?.stop();
        placeFlat();
        if (st.phase === 'playing') setPhaseBoth('ready');
      });
      session.addEventListener('visibilitychange', () => {
        if (session.visibilityState === 'visible') st.clock?.resume();
        else st.clock?.pause();
      });
      await r.xr.setSession(session);
      st.placePending = true;
      setInXR(true);
      await startRun();
    } catch (err) {
      setError(`Could not start VR: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [setPhaseBoth, startRun]);

  const playFlat = useCallback(async () => {
    await g.current.clock?.ctx.resume();
    placeFlat();
    await startRun();
  }, [startRun]);

  const backToReady = useCallback(() => {
    const st = g.current;
    st.clock?.stop();
    st.stage?.reset();
    if (st.stage) { st.stage.results.mesh.visible = false; st.stage.lyrics.mesh.visible = true; }
    setPhaseBoth('ready');
  }, [setPhaseBoth]);

  // Controller buttons and keys
  useEffect(() => {
    const st = g.current;
    const input = st.input;
    if (input) {
      input.onButton = (kind) => {
        if (kind === 'squeeze') {
          if (st.phase === 'results') void st.renderer?.xr.getSession()?.end();
          else st.placePending = true; // recenter
        } else if (kind === 'select' && st.phase === 'results' && performance.now() - st.resultsAt > 1200) {
          void startRun();
        }
      };
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (st.phase === 'playing' || st.phase === 'results') backToReady();
        else setLocation('/vr');
      } else if (e.key.toLowerCase() === 'r' && st.phase === 'results') void startRun();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, startRun, backToReady, setLocation]);

  // ── Frame loop ───────────────────────────────────────────────────────────
  function frame(time: number) {
    const st = g.current;
    const r = st.renderer, stage = st.stage, input = st.input, clock = st.clock, engine = st.engine;
    if (!r || !stage || !input || !clock || !engine) return;
    const dt = st.lastFrame ? Math.min(0.05, (time - st.lastFrame) / 1000) : 1 / 72;
    if (st.lastFrame && st.phase === 'playing' && r.xr.isPresenting) { st.xrFrames++; st.xrSeconds += (time - st.lastFrame) / 1000; }
    st.lastFrame = time;

    if (r.xr.isPresenting && st.placePending && placeInFrontOfHead()) st.placePending = false;

    const playing = st.phase === 'playing';
    const t = playing || st.phase === 'results' ? clock.now() : -LEAD_IN;
    const nowMs = performance.now();

    // Strikes
    const strikes = input.poll(dt, nowMs);
    if (playing) {
      for (const s of strikes) {
        stage.flashLane(s.lane, 0.35);
        const ev = engine.strike(s.lane, s.dir, t);
        if (!ev) continue;
        input.consume(s, nowMs);
        stage.onJudge(ev, t);
        if (ev.judgment !== 'MISS' && ev.error !== 0) { st.errSum += ev.error; st.errCount++; }
        if (ev.judgment !== 'MISS') {
          const strength = ev.judgment === 'PERFECT+' ? 1 : ev.judgment === 'PERFECT' ? 0.8 : 0.5;
          clock.tick(s.lane, strength);
          if (s.source >= 0) input.buzz(s.source, 0.35 + strength * 0.5, 35);
        } else if (s.source >= 0) input.buzz(s.source, 0.15, 20);
      }
    }
    const held = input.held();
    if (playing) {
      const res = engine.tick(t, (l) => held[l]);
      for (const ns of res.missed) stage.onMiss(ns, t);
      for (const ev of res.tails) {
        stage.onJudge(ev, t);
        if (ev.judgment !== 'MISS') clock.tick(ev.lane, 1);
      }
    }

    stage.update(t, dt, engine, held);

    // HUD (redraw only when something on it changed)
    const s = st.song!;
    const progress = clock.duration > 0 ? Math.max(0, t) / clock.duration : 0;
    const status = playing ? (t < 0 ? 'GET READY' : '') : st.phase === 'ready' ? (r.xr.isPresenting ? '' : 'PREVIEW') : '';
    const hudKey = `${engine.stats.score}|${engine.stats.combo}|${engine.accuracy.toFixed(1)}|${Math.round(progress * 200)}|${status}`;
    if (hudKey !== st.hudKey) {
      st.hudKey = hudKey;
      drawHud(stage.hud, { title: s.title, score: engine.stats.score, combo: engine.stats.combo, accuracy: engine.accuracy, progress, accent: st.accent, status });
    }

    // Poetic Lines (countdown before the downbeat)
    if (stage.lyrics.mesh.visible) {
      let key: string;
      if (playing && t < 0) {
        const n = Math.ceil(-t);
        key = n > 3 ? 'ready' : `c${n}`;
        if (key !== st.lyricKey) { st.lyricKey = key; drawLyricLine(stage.lyrics, null, t, st.lyricColors, n > 3 ? s.title.toUpperCase() : String(n)); }
      } else if (playing) {
        const { line, idx } = currentLine(st.lines, t);
        // Redraw when a word starts as well as when one ends: timed lyrics have gaps.
        const active = line ? line.words.findIndex((w) => t < w.end) : -1;
        key = `${idx}:${active}:${line && active >= 0 && t >= line.words[active].start ? 1 : 0}`;
        if (key !== st.lyricKey) { st.lyricKey = key; drawLyricLine(stage.lyrics, line, t, st.lyricColors); }
      } else {
        key = 'title';
        if (key !== st.lyricKey) { st.lyricKey = key; drawLyricLine(stage.lyrics, null, 0, st.lyricColors, s.title.toUpperCase()); }
      }
    }

    if (playing && t > engine.lastNoteEnd + 1.5 && engine.finished) finishRun();

    r.render(stage.scene, stage.flatCamera);
  }

  // ── Overlay UI (flat screen only; inside VR everything is in the scene) ──
  return (
    <div className="fixed inset-0 bg-black text-white select-none">
      <div ref={hostRef} className="absolute inset-0" />

      <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none">
        <Link href="/vr" className="pointer-events-auto font-mono text-xs tracking-widest text-white/70 hover:text-white bg-black/40 px-3 py-2 rounded">‹ SONGS</Link>
        <span className="font-mono text-[10px] tracking-[0.3em] text-cyan-300/70 bg-black/40 px-2 py-1 rounded">PIM VR · PROTOTYPE</span>
      </div>

      {phase === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          <p className="font-mono text-sm tracking-widest text-white/70">LOADING TRANSMISSION</p>
          <div className="w-64 h-1 bg-white/10 rounded"><div className="h-full bg-cyan-300 rounded transition-all" style={{ width: `${loadPct}%` }} /></div>
        </div>
      )}

      {phase === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
          <p className="text-red-300 font-mono">{error}</p>
          <Link href="/vr" className="underline text-white/70">Back to songs</Link>
        </div>
      )}

      {phase === 'ready' && !inXR && song && (
        <div className="absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-black via-black/80 to-transparent">
          <div className="max-w-xl mx-auto text-center">
            <h2 className="text-2xl font-black">{song.title}</h2>
            <p className="font-mono text-xs text-white/50 mt-1">DAY {song.day} · {song.bpm} BPM · LV {song.difficultyLevel}</p>
            <div className="flex justify-center gap-2 mt-4">
              {RIDE_MODES.map((m) => (
                <button key={m} onClick={() => setRide(m)} className={`font-mono text-xs tracking-widest px-3 py-2 rounded border ${ride === m ? 'border-cyan-300 text-cyan-200 bg-cyan-300/10' : 'border-white/20 text-white/60'}`}>
                  {m.toUpperCase()}
                </button>
              ))}
            </div>
            <p className="font-mono text-[11px] text-white/55 mt-2">
              {RIDE_NOTES[ride]}
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-3 mt-4">
              {xrOk && (
                <button onClick={enterVR} className="px-6 py-3 rounded-lg bg-cyan-300 text-black font-black tracking-wide hover:bg-cyan-200">ENTER VR</button>
              )}
              <button onClick={playFlat} className={`px-6 py-3 rounded-lg font-bold tracking-wide border ${xrOk ? 'border-white/25 text-white/80' : 'bg-cyan-300 text-black border-cyan-300 font-black'}`}>
                {xrOk ? 'PLAY ON SCREEN' : 'PLAY PREVIEW'}
              </button>
            </div>
            <p className="font-mono text-[11px] text-white/45 mt-3">
              {xrOk ? 'In VR: hit the pads with the mallets, or put the controllers down and use your hands. Slash swipe notes along their arrow, stay in the lane for holds, follow slides across, and slash out of a hold that ends in an arrow. Recenter with grip, or pinch both hands for a second.' : 'Preview: A S D (or J K L) or tap a lane. Swipe notes accept any hit, hold-swipes let go at the tail, slides finish in the lane they lead to.'}
            </p>
            {error && <p className="text-red-300 font-mono text-xs mt-2">{error}</p>}
          </div>
        </div>
      )}

      {phase === 'results' && !inXR && summary && (
        <div className="absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-black via-black/80 to-transparent">
          <div className="max-w-md mx-auto text-center">
            <p className="font-mono text-xs text-white/50">{summary.isNewBest ? 'NEW VR BEST' : `VR BEST ${summary.best.toLocaleString('en-US')}`}</p>
            <div className="flex justify-center gap-3 mt-3">
              <button onClick={() => void startRun()} className="px-6 py-3 rounded-lg bg-cyan-300 text-black font-black">PLAY AGAIN</button>
              <button onClick={backToReady} className="px-6 py-3 rounded-lg border border-white/25 text-white/80 font-bold">RIDE / VR</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function VRPage() {
  const params = useParams<{ songId?: string }>();
  return params.songId ? <VRGame key={params.songId} songId={params.songId} /> : <VRSongPicker />;
}
