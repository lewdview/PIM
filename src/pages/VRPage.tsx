// ═══════════════════════════════════════════════════════════════
//  /vr and /vr/:songId — PIM in a headset (WebXR prototype)
//  Same songs, Chart Master charts, timing windows, cover-art colours
//  and Poetic Lines as the flat game. On a Quest or Vision Pro the
//  "Enter VR" button starts an immersive session; anywhere else the
//  same scene plays on screen as a preview.
//
//  Two ways to play: Slice (cut, catch and throw notes with your hands)
//  and Ride (strike pads on a track that climbs, banks and rolls).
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
import { resolveGameCover } from '../utils/gameCover';
import { readCover, type LevelLook } from '../xr/vrColors';
import { SliceJudge, fitToTwoHands, noteHeights } from '../xr/vrSlice';
import { VREngine } from '../xr/vrEngine';
import { Signal, REWIND_ANIM, STRIKES } from '../xr/vrRewind';
import { VRStage, type PlayMode } from '../xr/vrScene';
import { LAUNCH, RIDE_MODES, type RideMode } from '../xr/vrRide';
import { selectSongArchetype } from './GamePlay/archetypes';
import { getStageStarts } from './GamePlay/stageTimeline';
import { VRInput } from '../xr/vrInput';
import { SongClock } from '../xr/vrAudio';
import { loadPanelFonts } from '../xr/vrLook';
import { drawHud, drawLyricLine, drawResults, judgmentColors } from '../xr/vrText';

type Phase = 'loading' | 'ready' | 'playing' | 'results' | 'error';

const LEAD_IN = LAUNCH;
const RIDE_KEY = 'pim_vr_ride';
const PLAY_KEY = 'pim_vr_play';
const RIDE_NOTES: Record<RideMode, string> = {
  smooth: 'Gentle curves and hills, horizon stays level.',
  rush: 'Bigger drops and leaning turns. Never upside down.',
  coaster: 'Steep drops, banked turns and barrel rolls. Not for a first time in VR.',
};
/** Each way of playing keeps its own best: they are different skills. */
const bestKey = (play: PlayMode, id: string) => (play === 'slice' ? `pim_vr_slice_best_${id}` : `pim_vr_best_${id}`);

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
  // Deluxe charts are open in VR for everyone: VR pays no rewards yet, so nothing to unlock.
  const [deluxe, setDeluxe] = useState(() => localStorage.getItem('pim_vr_chart') === 'deluxe');
  useEffect(() => localStorage.setItem('pim_vr_chart', deluxe ? 'deluxe' : 'standard'), [deluxe]);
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
          Put the controllers down and play with your hands. Slice the notes out of the air, take hold of the mic and stay on it, catch the arrows and throw them the way they point. Or switch to Ride and take the coaster.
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
        <div className="mt-3 flex gap-2 font-mono text-xs tracking-widest">
          {(['standard', 'deluxe'] as const).map((k) => (
            <button
              key={k}
              onClick={() => setDeluxe(k === 'deluxe')}
              className={`px-3 py-2 rounded border ${(k === 'deluxe') === deluxe ? 'border-cyan-300/70 bg-cyan-300/10 text-cyan-200' : 'border-white/15 text-white/55 hover:text-white'}`}
            >
              {k === 'deluxe' ? 'DELUXE CHARTS' : 'STANDARD CHARTS'}
            </button>
          ))}
          {deluxe && <span className="self-center text-white/45">Denser charts, with mines: don't cut the red spikes.</span>}
        </div>
        <div className="mt-4 grid gap-2">
          {!songs && <p className="text-white/50 font-mono text-sm">Loading catalog…</p>}
          {shown.map((s) => (
            <Link key={s.id} href={`/vr/${s.id}${deluxe && !s.id.endsWith('_deluxe') ? '_deluxe' : ''}`} className="flex items-center gap-3 p-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 hover:border-cyan-300/40 transition-colors">
              {s.coverArt ? <img src={s.coverArt} alt="" loading="lazy" className="w-12 h-12 rounded object-cover" /> : <div className="w-12 h-12 rounded bg-white/10" />}
              <div className="min-w-0 flex-1">
                <div className="font-bold truncate">{s.title}</div>
                <div className="font-mono text-xs text-white/45">DAY {s.day} · {s.bpm} BPM · LV {s.difficultyLevel}{deluxe ? ' · DELUXE' : ''}</div>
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
  const [play, setPlay] = useState<PlayMode>(() => (localStorage.getItem(PLAY_KEY) === 'ride' ? 'ride' : 'slice'));
  const [look, setLook] = useState<LevelLook | null>(null);
  const [summary, setSummary] = useState<{ score: number; accuracy: number; maxCombo: number; best: number; isNewBest: boolean } | null>(null);

  // Long-lived objects live in one ref so the frame loop never sees stale React state.
  const g = useRef<{
    renderer?: THREE.WebGLRenderer;
    stage?: VRStage;
    input?: VRInput;
    clock?: SongClock;
    engine?: VREngine;
    judge?: SliceJudge;
    play: PlayMode;
    look?: LevelLook;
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
    /** Strikes, the heal gauge and rewinds. */
    signal: Signal;
    lost: boolean;
  }>({ signal: new Signal(), lost: false, play: 'slice', lines: [], phase: 'loading', placePending: false, lastFrame: 0, xrFrames: 0, xrSeconds: 0, errSum: 0, errCount: 0, resultsAt: 0, hudKey: '', lyricKey: '', accent: '#7cf9ff', lyricColors: { sung: '#ffffff', current: '#7cf9ff', upcoming: 'rgba(255,255,255,0.45)' } });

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
        const [cover, lines] = await Promise.all([
          readCover(resolveGameCover(s), s.coverArt),
          s.day ? loadLyricsForDay(s.day).catch(() => [] as TimedLine[]) : Promise.resolve([] as TimedLine[]),
          clock.load(s.audioUrl, s.day, (p) => !cancelled && setLoadPct(Math.round(p))),
          loadPanelFonts(),
        ]);
        if (cancelled) return;

        st.look = cover;
        setLook(cover);
        st.accent = cover.accent;
        st.lyricColors = { sung: cover.accent, current: cover.light, upcoming: 'rgba(255,255,255,0.5)' };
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

        const stage = new VRStage({
          look: cover,
          play,
          mode: ride,
          bpm: s.bpm,
          archetype: selectSongArchetype(s),
          stageStarts: getStageStarts(s),
          end: new VREngine(s.notes, s.difficultyLevel || 5).lastNoteEnd,
          seed: s.id,
          approach: approachTime(s.difficultyLevel || 5),
          title: s.title,
          notes: s.notes,
        });
        const input = new VRInput(renderer, stage, renderer.domElement);
        st.renderer = renderer;
        st.stage = stage;
        st.input = input;
        st.play = play;
        input.setSlicing(play === 'slice');
        newEngine();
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
      st.renderer = st.stage = st.input = st.clock = st.engine = st.judge = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId]);

  useEffect(() => {
    localStorage.setItem(RIDE_KEY, ride);
    g.current.stage?.setMode(ride);
  }, [ride]);

  useEffect(() => {
    const st = g.current;
    localStorage.setItem(PLAY_KEY, play);
    st.play = play;
    st.stage?.setPlay(play);
    st.input?.setSlicing(play === 'slice');
    if (st.song) { newEngine(); st.stage?.reset(); placeFlat(); }
  }, [play]);

  /** A fresh chart for the way of playing that's selected. */
  function newEngine() {
    const st = g.current, s = st.song, stage = st.stage;
    if (!s || !stage) return;
    const level = s.difficultyLevel || 5;
    if (st.play === 'slice') {
      const engine = (st.engine = new VREngine(fitToTwoHands(s.notes), level, s.timingProfile, 'slice'));
      st.judge = new SliceJudge(engine, noteHeights(engine.notes, s.bpm, getStageStarts(s), s.id), (l) => stage.laneX(l), { bpm: s.bpm, stageStarts: getStageStarts(s), seed: s.id });
    } else {
      st.engine = new VREngine(s.notes, level, s.timingProfile);
      st.judge = undefined;
    }
  }

  // ── Placement ────────────────────────────────────────────────────────────
  function placeFlat() {
    const st = g.current;
    if (!st.stage || !hostRef.current) return;
    st.stage.stage.position.set(0, 1.0, -0.6);
    st.stage.stage.rotation.set(0, 0, 0);
    const cam = st.stage.flatCamera;
    cam.aspect = hostRef.current.clientWidth / Math.max(1, hostRef.current.clientHeight);
    if (st.play === 'slice') { cam.position.set(0, 1.5, 0.95); cam.lookAt(0, 1.3, -4); }
    else { cam.position.set(0, 1.72, 0.75); cam.lookAt(0, 1.05, -4); }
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
    newEngine();
    st.stage.reset();
    st.stage.results.mesh.visible = false;
    st.stage.lyrics.mesh.visible = true;
    st.hudKey = st.lyricKey = '';
    st.xrFrames = st.xrSeconds = st.errSum = st.errCount = 0;
    st.signal.reset();
    st.lost = false;
    setSummary(null);
    await st.clock.start(LEAD_IN);
    setPhaseBoth('playing');
  }, [setPhaseBoth]);

  const finishRun = useCallback(() => {
    const st = g.current;
    const e = st.engine, stage = st.stage, s = st.song;
    if (!e || !stage || !s || st.phase !== 'playing') return;
    const score = e.stats.score;
    const prev = Number(localStorage.getItem(bestKey(st.play, songId)) || 0);
    // A run that lost the signal doesn't set a best.
    const isNewBest = !st.lost && score > prev;
    if (isNewBest) localStorage.setItem(bestKey(st.play, songId), String(score));
    if (st.lost) st.clock?.hush(); // the music cuts out; the world keeps drifting behind the results
    const best = Math.max(prev, score);
    const inXr = !!st.renderer?.xr.isPresenting;
    st.resultsAt = performance.now();
    const avg = Math.round((st.errSum / Math.max(1, st.errCount)) * 1000);
    const stats = `${Math.round(st.xrFrames / Math.max(1, st.xrSeconds))} FPS  ·  ${Math.abs(avg)} MS ${avg < 0 ? 'EARLY' : 'LATE'}`;
    const moved = st.judge && inXr ? `  ·  HANDS MOVED ${Math.round(st.judge.travelled)} M` : '';
    const menu = st.input?.usingHands ? 'PINCH: PLAY AGAIN  ·  PINCH BOTH, HOLD: EXIT' : 'TRIGGER: PLAY AGAIN  ·  GRIP: EXIT VR';
    drawResults(stage.results, {
      title: st.lost ? `${s.title} · SIGNAL LOST` : s.title,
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
      colors: judgmentColors(st.look!),
      footer: inXr ? `${menu}\n${stats}${moved}` : 'R: PLAY AGAIN  ·  ESC: BACK',
    });
    stage.results.mesh.visible = true;
    stage.lyrics.mesh.visible = false;
    setSummary({ score, accuracy: e.finalAccuracy, maxCombo: e.stats.maxCombo, best, isNewBest });
    setPhaseBoth('results');
  }, [setPhaseBoth, songId]);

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

    const nowMs = performance.now();
    const signal = st.signal;
    // Signal lost: the world runs backwards, then the song picks up from there.
    let rewinding = false;
    const back = st.phase === 'playing' ? signal.rewindTime(nowMs / 1000) : null;
    if (back === null && signal.rewinding && st.phase === 'playing') {
      const to = signal.finishRewind();
      void clock.seek(to + clock.lag); // so the clock reads `to`, where the world stopped
    } else if (back !== null) rewinding = true;
    const playing = st.phase === 'playing' && !rewinding;
    const t = rewinding ? back! : st.phase === 'playing' || st.phase === 'results' ? clock.now() : -LEAD_IN;
    const onSignal = (ev: ReturnType<Signal['miss']>) => {
      if (ev === 'rewind' && signal.rewinding) {
        const { to, from } = signal.rewinding;
        engine.rewind(to, from);
        st.judge?.rewind();
        stage.reset();
        clock.hush();
        clock.rewindSound(REWIND_ANIM);
        for (const b of input.bodies) input.buzz(b.id, 0.8, 300);
      } else if (ev === 'lost') {
        st.lost = true;
        finishRun();
      } else if (ev === 'strike') for (const b of input.bodies) input.buzz(b.id, 0.6, 80);
    };
    const strike = (time: number) => onSignal(signal.miss(time, nowMs / 1000));

    // Strikes
    const strikes = input.poll(dt, nowMs);
    if (playing) {
      for (const s of strikes) {
        stage.flashLane(s.lane, 0.35);
        const ev = engine.strike(s.lane, s.dir, t);
        if (!ev) continue;
        input.consume(s, nowMs);
        // A key or a tap cuts too: swing it up and across, so the preview looks like the real thing.
        if (st.judge) stage.onSlice({ kind: ev.ns.holdActive ? 'catch' : 'cut', ev, body: -1, x: stage.laneX(ev.lane), y: st.judge.height(ev.ns), dx: ev.lane === 2 ? -0.75 : 0.75, dy: 0.66 }, st.judge, t);
        else stage.onJudge(ev, t);
        if (ev.judgment !== 'MISS' && ev.error !== 0) { st.errSum += ev.error; st.errCount++; }
        if (ev.judgment !== 'MISS') {
          const strength = ev.judgment === 'PERFECT+' ? 1 : ev.judgment === 'PERFECT' ? 0.8 : 0.5;
          clock.tick(s.lane, strength);
          if (s.source >= 0) input.buzz(s.source, 0.35 + strength * 0.5, 35);
        } else {
          if (s.source >= 0) input.buzz(s.source, 0.15, 20);
          strike(t);
        }
      }
    }
    const judge = st.judge;
    if (playing && judge) {
      for (const e of judge.update(t, dt, input.bodies)) {
        stage.onSlice(e, judge, t);
        if (e.ev.judgment === 'MISS') { input.buzz(e.body, e.kind === 'mine' ? 0.9 : 0.15, e.kind === 'mine' ? 150 : 20); strike(t); continue; }
        if (e.kind === 'cut' && e.ev.error !== 0) { st.errSum += e.ev.error; st.errCount++; }
        const strength = e.ev.judgment === 'PERFECT+' ? 1 : e.ev.judgment === 'PERFECT' ? 0.8 : 0.5;
        clock.tick(e.ev.lane, strength);
        input.buzz(e.body, 0.35 + strength * 0.5, e.kind === 'catch' ? 60 : 35);
      }
    }
    const held = judge ? input.keysHeld() : input.held();
    if (playing) {
      const res = engine.tick(t, (l, ns) => held[l] || !!judge?.held(l, ns));
      for (const ns of res.missed) {
        stage.onMiss(ns, t, judge && judge.height(ns) + 0.2);
        strike(t);
      }
      for (const ev of res.tails) {
        if (judge) stage.onSlice({ kind: ev.judgment === 'MISS' ? 'miss' : 'throw', ev, body: -1, x: stage.laneX(ev.lane), y: judge.height(ev.ns), dx: 0, dy: 1 }, judge, t);
        else stage.onJudge(ev, t);
        if (ev.judgment !== 'MISS') clock.tick(ev.lane, 1);
        else strike(t);
      }
      // Holding heals: a full gauge takes back a strike.
      let holding = false;
      for (let i = engine.windowStart; i < engine.notes.length && engine.notes[i].note.time <= t; i++) if (engine.notes[i].holdActive) { holding = true; break; }
      if (signal.tick(dt, holding) === 'healed') {
        clock.healSound();
        stage.flashLane(0, 0.6); stage.flashLane(1, 0.6); stage.flashLane(2, 0.6);
        for (const b of input.bodies) input.buzz(b.id, 0.5, 120);
      }
    }

    stage.update(t, dt, engine, held);
    if (judge) stage.updateSlice(t, dt, engine, judge, input.bodies);

    // HUD (redraw only when something on it changed)
    const s = st.song!;
    const progress = clock.duration > 0 ? Math.max(0, t) / clock.duration : 0;
    const status = rewinding ? 'SIGNAL LOST · REWINDING' : playing ? (t < 0 ? 'GET READY' : '') : st.phase === 'ready' ? (r.xr.isPresenting ? '' : 'PREVIEW') : '';
    const hudKey = `${engine.stats.score}|${engine.stats.combo}|${engine.accuracy.toFixed(1)}|${Math.round(progress * 200)}|${status}|${signal.strikes}|${Math.round(signal.heal * 50)}|${signal.rewindsLeft}`;
    if (hudKey !== st.hudKey) {
      st.hudKey = hudKey;
      drawHud(stage.hud, {
        title: songId.endsWith('_deluxe') ? `${s.title} · DELUXE` : s.title, score: engine.stats.score, combo: engine.stats.combo, accuracy: engine.accuracy, progress, accent: st.accent, status,
        strikes: signal.strikes, maxStrikes: STRIKES, heal: signal.heal, rewindsLeft: signal.rewindsLeft,
      });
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
  // The song's screen takes its colours from the cover too. (Song list and page label keep PIM's own.)
  const tint = { '--lvl': look?.accent ?? '#ffffff' } as React.CSSProperties;
  return (
    <div className="fixed inset-0 bg-black text-white select-none" style={tint}>
      <div ref={hostRef} className="absolute inset-0" />

      <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none">
        <Link href="/vr" className="pointer-events-auto font-mono text-xs tracking-widest text-white/70 hover:text-white bg-black/40 px-3 py-2 rounded">‹ SONGS</Link>
        <span className="font-mono text-[10px] tracking-[0.3em] text-cyan-300/70 bg-black/40 px-2 py-1 rounded">PIM VR · PROTOTYPE</span>
      </div>

      {phase === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          <p className="font-mono text-sm tracking-widest text-white/70">LOADING TRANSMISSION</p>
          <div className="w-64 h-1 bg-white/10 rounded"><div className="h-full bg-[var(--lvl)] rounded transition-all" style={{ width: `${loadPct}%` }} /></div>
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
              {(['slice', 'ride'] as PlayMode[]).map((m) => (
                <button key={m} onClick={() => setPlay(m)} className={`font-black text-sm tracking-widest px-6 py-2.5 rounded border-2 ${play === m ? 'border-[var(--lvl)] text-[var(--lvl)] bg-white/10' : 'border-white/20 text-white/60'}`}>
                  {m.toUpperCase()}
                </button>
              ))}
            </div>
            {play === 'ride' && <div className="flex justify-center gap-2 mt-3">
              {RIDE_MODES.map((m) => (
                <button key={m} onClick={() => setRide(m)} className={`font-mono text-xs tracking-widest px-3 py-2 rounded border ${ride === m ? 'border-[var(--lvl)] text-[var(--lvl)] bg-white/10' : 'border-white/20 text-white/60'}`}>
                  {m.toUpperCase()}
                </button>
              ))}
            </div>}
            <p className="font-mono text-[11px] text-white/55 mt-2">
              {play === 'slice' ? 'Cut the notes out of the air. Give yourself room to swing: an arm’s length clear on every side.' : RIDE_NOTES[ride]}
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-3 mt-4">
              {xrOk && (
                <button onClick={enterVR} className="px-6 py-3 rounded-lg bg-[var(--lvl)] text-black font-black tracking-wide hover:brightness-110">ENTER VR</button>
              )}
              <button onClick={playFlat} className={`px-6 py-3 rounded-lg font-bold tracking-wide border ${xrOk ? 'border-white/25 text-white/80' : 'bg-[var(--lvl)] text-black border-[var(--lvl)] font-black'}`}>
                {xrOk ? 'PLAY ON SCREEN' : 'PLAY PREVIEW'}
              </button>
            </div>
            <p className="font-mono text-[11px] text-white/45 mt-3">
              {play === 'slice' ? (xrOk
                ? 'Put the controllers down and use your hands (controllers work too). Slice the art. Put a hand in the sector for a mic and stay until its line runs out. Arrows: catch the note and pull it, or carry it across. Pinch both hands for a second to recenter.'
                : 'Preview: A S D (or J K L) or tap a lane. Hold for mics, finish slides in the lane they lead to.')
                : xrOk ? 'In VR: hit the pads with the mallets, or put the controllers down and use your hands. Slash swipe notes along their arrow, stay in the lane for holds, follow slides across, and slash out of a hold that ends in an arrow. Recenter with grip, or pinch both hands for a second.' : 'Preview: A S D (or J K L) or tap a lane. Swipe notes accept any hit, hold-swipes let go at the tail, slides finish in the lane they lead to.'}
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
              <button onClick={() => void startRun()} className="px-6 py-3 rounded-lg bg-[var(--lvl)] text-black font-black">PLAY AGAIN</button>
              <button onClick={backToReady} className="px-6 py-3 rounded-lg border border-white/25 text-white/80 font-bold">SLICE / RIDE / VR</button>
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
