// Gen 1 numbers and labels, from the real module with its app imports bundled in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  stdin: { contents: "export * from './src/lib/gen1.ts'", resolveDir: root }, bundle: true, write: false, format: 'esm',
  plugins: [{ name: 'storage', setup(b) {
    b.onResolve({ filter: /supabaseClient$/ }, () => ({ path: 'storage', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: "export const STORAGE_BASE = 'https://files.test/';" }));
  } }],
});
const g = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

test('the week-one new song owns day 1', () => {
  assert.equal(g.gen1Label('TimeZone Kisses', g.gen1WeeklyNumber('timezone-kisses')),
    "th3scr1b3's beyond 365 days of light and dark : timezone kisses : gen1/wk1/day1");
  assert.equal(g.gen1Code(g.gen1WeeklyNumber('dont-fuck-with-yourself')), 'gen1/wk4/day22');
  assert.equal(g.gen1WeeklyNumber('success'), null);
  assert.match(g.gen1WeeklyAudio('timezone-kisses'), /\/gen1\/week1\/timezonekisses_gen1\.mp3$/);
  assert.equal(g.gen1WeeklyAudio('deadly'), null, 'plays from Audius until its master is up');
});

test('songs from the 365 are numbered by their place in the story', () => {
  assert.equal(g.gen1Code(g.gen1Number(1)), 'gen1/wk1/day4');
  assert.equal(g.gen1Code(g.gen1Number(77)), 'gen1/wk1/day1b', 'shares Friday with the new song');
  const all = Array.from({ length: 365 }, (_, i) => g.gen1Code(g.gen1Number(i + 1)));
  assert.equal(new Set(all).size, 365);
  assert.equal(g.gen1Number(366), null);
});

test('a story cover never changes a card someone owns; it is for the free second card', () => {
  const live = { 2: ['poster', 'lb', 'story'], 77: ['story'] };
  assert.match(g.getGen1CoverUrl(2, 'common', live), /\/poster\/day-002\.jpg$/);
  assert.match(g.getGen1CoverUrl(2, 'legendary', live), /\/lb\/day-002\.jpg$/);
  assert.equal(g.getGen1CoverUrl(77, 'common', live), null);
  assert.match(g.getGen1StoryCoverUrl(2, live), new RegExp(`/story/day-${String(g.gen1Number(2).day).padStart(3, '0')}\\.jpg$`));
  assert.match(g.getGen1StoryCoverUrl(77, live), /\/story\/day-001b\.jpg$/);
  assert.equal(g.getGen1StoryCoverUrl(1, live), null);
});
