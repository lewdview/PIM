// Every Gen 1 weekly song with a tempo has a Standard and a Deluxe chart, on that tempo's beat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateChart } from '../../src/game/chartMaster/validate.ts';

const read = (p) => JSON.parse(readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8'));
const songs = read('src/data/gen1_episodes.json').map((e) => e.newSong).filter((s) => s?.audio && s.bpm);

test('week one is baked', () => assert.ok(songs.some((s) => s.slug === 'timezone-kisses')));

for (const s of songs) for (const deluxe of [false, true]) {
  test(`${s.title}${deluxe ? ' (Deluxe)' : ''}`, () => {
    const c = read(`public/data/gen1/charts/${s.slug}${deluxe ? '_deluxe' : ''}.json`);
    assert.equal(c.bpm, s.bpm);
    assert.ok(Math.abs(c.duration - s.seconds) < 1.5, 'baked from the hosted master');
    assert.deepEqual(validateChart(c.notes, c.stages, c.duration, { deluxe }), []);
    const step = 60 / s.bpm / 4;
    const at = c.notes[0].time;
    const off = c.notes.filter((n) => { const k = (n.time - at) / step; return Math.abs(k - Math.round(k)) * step > 0.02; });
    assert.equal(off.length, 0, `${off.length} notes off the beat`);
  });
}
