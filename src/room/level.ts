// @ts-nocheck
// A level started by a card: the same Slice game as /vr (src/xr), so a fix there lands here too.
import * as THREE from 'three';
import { getSongById, isSongTimeLocked } from '../game/api';
import { loadLyricsForDay } from '../pages/GamePlay/trackLyrics';
import { approachTime } from '../pages/GamePlay/geometry';
import { selectSongArchetype } from '../pages/GamePlay/archetypes';
import { getStageStarts } from '../pages/GamePlay/stageTimeline';
import { VREngine, holdLaneAt, releaseDir, slideTarget } from '../xr/vrEngine';
import { SliceJudge, fitToTwoHands, noteHeights } from '../xr/vrSlice';
import { Signal, REWIND_ANIM, STRIKES } from '../xr/vrRewind';
import { VRStage } from '../xr/vrScene';
import { LAUNCH } from '../xr/vrRide';
import { VRInput } from '../xr/vrInput';
import { SongClock } from '../xr/vrAudio';
import { loadPanelFonts } from '../xr/vrLook';
import { drawHud, drawLyricLine } from '../xr/vrText';

export class Level {
  constructor(renderer, look, songId, onEnd) { Object.assign(this, { renderer, look, songId, onEnd }); this.clock = new SongClock(); this.signal = new Signal(); this.auto = false; this.assisted = false; this.skipped = false; this.state = 'loading'; }
  /** Throws { code: 'locked' } for a song that isn't out, and an ordinary error when something didn't load. */
  async load(progress) {
    const s = await getSongById(this.songId); if (this.dead) return;
    if (!s || isSongTimeLocked(s)) throw Object.assign(Error('not out yet'), { code: 'locked' });
    if (!s.audioUrl || !(s.notes?.length >= 10)) throw Error('no chart or audio');
    s.difficultyLevel ||= 5; this.s = s; this.starts = getStageStarts(s);
    const [lines] = await Promise.all([s.day ? loadLyricsForDay(s.day).catch(() => []) : [], this.clock.load(s.audioUrl, s.day, progress), loadPanelFonts()]); if (this.dead) return;
    this.lines = lines;
    this.stage = new VRStage({ look: this.look, play: 'slice', mode: 'smooth', bpm: s.bpm, archetype: selectSongArchetype(s), stageStarts: this.starts, end: new VREngine(s.notes, s.difficultyLevel).lastNoteEnd, seed: s.id, approach: approachTime(s.difficultyLevel), title: s.title, notes: s.notes });
    this.input = new VRInput(this.renderer, this.stage, this.renderer.domElement); this.input.setSlicing(true);
    this.input.onButton = (kind) => { if (kind !== 'squeeze') return; const now = performance.now(); if (now - (this.grip ?? 0) < 1500) this.finish('eject'); else this.place(); this.grip = now; }; // once recentres, twice ejects
    this.colors = { sung: this.look.accent, current: this.look.light, upcoming: 'rgba(255,255,255,0.5)' };
    this.stage.stage.position.set(0, 1, -0.6); this.stage.results.mesh.visible = false; this.fresh(0); this.resize();
  }
  fresh(from) {
    const s = this.s, notes = s.notes.filter((n) => n.time >= from), e = this.engine = new VREngine(fitToTwoHands(notes), s.difficultyLevel, s.timingProfile, 'slice');
    this.judge = new SliceJudge(e, noteHeights(e.notes, s.bpm, this.starts, this.s.id), (l) => this.stage.laneX(l), { bpm: s.bpm, stageStarts: this.starts, seed: this.s.id });
    this.stage.reset(); this.signal.reset(); this.hudKey = this.lyricKey = '';
  }
  resize() { const c = this.stage?.flatCamera, el = this.renderer.domElement; if (!c) return; c.aspect = el.clientWidth / Math.max(1, el.clientHeight); c.fov = c.aspect < 1 ? 84 : 68; c.position.set(0, 1.5, c.aspect < 1 ? 1.25 : 0.95); c.lookAt(0, 1.3, -4); c.updateProjectionMatrix(); }
  place() { const cam = this.renderer.xr.getCamera(), h = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld); if (h.y < 0.4) return false; const f = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(cam.matrixWorld)); f.y = 0; f.normalize(); this.stage.stage.position.set(h.x + f.x * 0.6, h.y - 0.55, h.z + f.z * 0.6); this.stage.stage.rotation.set(0, Math.atan2(-f.x, -f.z), 0); return true; }
  async start() { await this.clock.start(LAUNCH); this.state = 'playing'; this.placed = false; }
  async skip() { const from = this.starts[4] - 3; this.skipped = true; this.fresh(from); await this.clock.seek(from); }
  finish(why) { if (this.state !== 'playing') return; this.state = 'over'; const e = this.engine, s = e.stats; this.onEnd({ why, songId: this.songId, title: this.s.title, acc: why === 'done' ? e.finalAccuracy : e.accuracy, score: s.score, combo: s.maxCombo, misses: s.misses, moved: Math.round(this.judge.travelled), full: why === 'done' && !this.assisted && !this.skipped, assisted: this.assisted, skipped: this.skipped, at: this.clock.now() }); }
  pause(on) { on ? this.clock.pause() : this.clock.resume(); }
  frame(dt) {
    const { stage, engine, judge, clock, signal, input, renderer: r } = this, now = performance.now(); if (r.xr.isPresenting && !this.placed) this.placed = this.place();
    let t = this.state === 'loading' ? -LAUNCH : clock.now(), back = null; const live = this.state === 'playing';
    if (live) { back = signal.rewindTime(now / 1000); if (back === null && signal.rewinding) clock.seek(signal.finishRewind()); else if (back !== null) t = back; }
    const play = live && back === null;
    const sig = (ev) => { if (ev === 'rewind') { const { to, from } = signal.rewinding; engine.rewind(to, from); judge.rewind(); stage.reset(); clock.hush(); clock.rewindSound(REWIND_ANIM); } else if (ev === 'lost') this.finish('lost'); }, miss = () => sig(signal.miss(t, now / 1000));
    const strikes = input.poll(dt, now), held = input.keysHeld();
    if (play) {
      if (this.auto) for (const ns of engine.notes) { const n = ns.note; if (n.time > t + 0.02) break; if (ns.isMine) continue; const end = n.time + (n.holdDuration ?? 0);
        if (!ns.hit && !ns.missed && t >= n.time - 0.008) strikes.push({ lane: n.lane, dir: undefined, source: -1 });
        else if (ns.holdActive) { const to = slideTarget(n); if (to !== undefined) held[t > end - 0.03 ? to : n.lane] = true; else if (!releaseDir(n) || t < end) held[holdLaneAt(n, 0)] = held[n.lane] = true; } }
      for (const s of strikes) { stage.flashLane(s.lane, 0.35); const ev = engine.strike(s.lane, s.dir, t); if (!ev) continue; stage.onSlice({ kind: ev.ns.holdActive ? 'catch' : 'cut', ev, body: -1, x: stage.laneX(ev.lane), y: judge.height(ev.ns), dx: ev.lane === 2 ? -0.75 : 0.75, dy: 0.66 }, judge, t); if (ev.judgment === 'MISS') miss(); else clock.tick(s.lane, ev.judgment === 'PERFECT+' ? 1 : 0.7); }
      for (const e of judge.update(t, dt, input.bodies)) { stage.onSlice(e, judge, t); if (e.ev.judgment === 'MISS') { input.buzz(e.body, 0.5, 80); miss(); continue; } clock.tick(e.ev.lane, 0.8); input.buzz(e.body, 0.8, 40); }
      const res = engine.tick(t, (l, ns) => held[l] || !!judge.held(l, ns)); for (const ns of res.missed) { stage.onMiss(ns, t, judge.height(ns) + 0.2); miss(); }
      for (const ev of res.tails) { stage.onSlice({ kind: ev.judgment === 'MISS' ? 'miss' : 'throw', ev, body: -1, x: stage.laneX(ev.lane), y: judge.height(ev.ns), dx: 0, dy: 1 }, judge, t); if (ev.judgment === 'MISS') miss(); else clock.tick(ev.lane, 1); }
      let hold = false; for (let i = engine.windowStart; i < engine.notes.length && engine.notes[i].note.time <= t; i++) if (engine.notes[i].holdActive) { hold = true; break; } if (signal.tick(dt, hold) === 'healed') clock.healSound();
    }
    stage.update(t, dt, engine, held); stage.updateSlice(t, dt, engine, judge, input.bodies);
    const p = clock.duration ? Math.max(0, t) / clock.duration : 0, st = back !== null ? 'SIGNAL LOST · REWINDING' : t < 0 ? 'GET READY' : this.auto ? 'PLAYING ITSELF' : '', hk = [engine.stats.score, engine.stats.combo, engine.accuracy.toFixed(1), Math.round(p * 200), st, signal.strikes, Math.round(signal.heal * 50)].join();
    if (hk !== this.hudKey) { this.hudKey = hk; drawHud(stage.hud, { title: this.s.title, score: engine.stats.score, combo: engine.stats.combo, accuracy: engine.accuracy, progress: p, accent: this.look.accent, status: st, strikes: signal.strikes, maxStrikes: STRIKES, heal: signal.heal, rewindsLeft: signal.rewindsLeft }); }
    let line = null, id = -1; for (let i = 0; i < this.lines.length; i++) { const l = this.lines[i]; if (t >= l.start - 0.35 && t < Math.min(l.end + 0.3, this.lines[i + 1]?.start ?? 1e9)) { line = l; id = i; break; } if (l.start - 0.35 > t) break; }
    const n = Math.ceil(-t), act = line ? line.words.findIndex((w) => t < w.end) : -1, lk = t < 0 && live ? 'c' + n : `${id}:${act}`; if (lk !== this.lyricKey) { this.lyricKey = lk; drawLyricLine(stage.lyrics, t < 0 ? null : line, t, this.colors, t < 0 ? (n > 3 ? this.s.title.toUpperCase() : String(n)) : ''); }
    if (play && engine.finished && t > engine.lastNoteEnd + 3.2) this.finish('done');
  }
  dispose() { this.dead = true; this.clock.dispose(); this.input?.dispose(); this.stage?.dispose(); }
}
