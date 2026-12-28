#!/usr/bin/env node
/**
 * gen1_weekly_charts.ts — bakes the charts for Gen 1's weekly new songs.
 *
 * Without a baked chart, every player's browser forges its own from the audio,
 * and the tempo estimate leans toward 120 BPM. This bakes one Standard and one
 * Deluxe chart per song, from its real tempo, for everyone to play.
 *
 * A song is baked when its entry in src/data/gen1_episodes.json has both
 * "audio" (its Gen 1 master) and "bpm" (its real tempo).
 *
 *   node scripts/gen1_weekly_charts.ts            bake songs that have no chart yet
 *   node scripts/gen1_weekly_charts.ts --force    rebake all, after a master changes
 *   node scripts/gen1_weekly_charts.ts --check    report on the audio and write nothing
 *
 * Writes public/data/gen1/charts/<slug>.json and <slug>_deluxe.json.
 * Requires Node 22.18+ and ffmpeg on PATH.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANALYSIS_SAMPLE_RATE, CHART_MASTER_DELUXE_VERSION, CHART_MASTER_VERSION, analyzeAudio, generateMasterChart } from '../src/game/chartMaster/index.ts';
import { measureSync, validateChart } from '../src/game/chartMaster/validate.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'public/data/gen1/charts');
const force = process.argv.includes('--force');
const check = process.argv.includes('--check');

interface Song { title: string; slug: string; audio?: string; bpm?: number }
const episodes = JSON.parse(readFileSync(path.join(root, 'src/data/gen1_episodes.json'), 'utf8')) as { week: number; newSong?: Song }[];

const dir = mkdtempSync(path.join(tmpdir(), 'gen1-charts-'));
try {
  for (const { week, newSong: song } of episodes) {
    if (!song) continue;
    if (!song.audio || !song.bpm) { console.log(`week ${week} ${song.title}: skipped, needs "audio" and "bpm"`); continue; }
    if (!force && !check && existsSync(path.join(out, `${song.slug}_deluxe.json`))) { console.log(`week ${week} ${song.title}: already baked`); continue; }

    const res = await fetch(song.audio);
    if (!res.ok) throw new Error(`${song.title}: audio returned ${res.status}`);
    const file = path.join(dir, `${song.slug}.mp3`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(ANALYSIS_SAMPLE_RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
    const pcm = new Float32Array(raw.byteLength / 4);
    new Uint8Array(pcm.buffer).set(raw);
    const duration = pcm.length / ANALYSIS_SAMPLE_RATE;
    const an = analyzeAudio(pcm, ANALYSIS_SAMPLE_RATE);

    for (const deluxe of [false, true]) {
      const { notes, stages, report } = generateMasterChart(pcm, ANALYSIS_SAMPLE_RATE, { bpm: song.bpm, tempo: song.bpm, duration, difficultyLevel: 5, day: 900 + week, deluxe }, an);
      const name = `week ${week} ${song.title}${deluxe ? ' (Deluxe)' : ''}`;
      const issues = validateChart(notes, stages, duration, { deluxe });
      if (issues.length) throw new Error(`${name}: ${issues.slice(0, 5).join('; ')}`);
      // A typed-in tempo that is wrong shows up here: the fitted grid walks away from it.
      if (Math.abs(report.bpm / report.catalogBpm - 1) > 0.004) throw new Error(`${name}: the audio fits ${report.bpm} BPM, not ${song.bpm}`);
      const { sync, randomBaseline } = measureSync(an, notes);
      console.log(`${name}: ${notes.length} notes, ${report.bpm} BPM, ${Math.round(sync * 100)}% on a hit (chance ${Math.round(randomBaseline * 100)}%), camera changes at ${report.povTimes.join('s and ')}s`);
      if (check) continue;
      mkdirSync(out, { recursive: true });
      writeFileSync(path.join(out, `${song.slug}${deluxe ? '_deluxe' : ''}.json`), JSON.stringify({
        chartVersion: deluxe ? CHART_MASTER_DELUXE_VERSION : CHART_MASTER_VERSION, bpm: song.bpm, duration: Math.round(duration * 10) / 10, stages, notes,
      }));
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
