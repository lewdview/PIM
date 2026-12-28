// The site, the pack engine, the database and the cards' own pages must agree on what a Mythic's number means.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { MYTHICS, MYTHIC_FINISHES, dedicatedFor, mythicCopy, mythicStill } from '../../src/lib/gen1Mythics.ts';
import * as engine from '../functions/vault-engine/gameLogic.ts';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const sql = read('supabase/migrations/20261228090000_gen1_mythics.sql');

test('finish ranges match everywhere and never overlap', () => {
  const page = read('public/mythics/mythic.js');
  let next = 0;
  for (const [finish, f] of Object.entries(engine.MYTHIC_FINISHES)) {
    assert.equal(f.from, next); next = f.from + f.run;
    assert.deepEqual({ from: MYTHIC_FINISHES[finish].from, run: MYTHIC_FINISHES[finish].run }, { ...f });
    assert.ok(sql.includes(`('${finish}', ${f.from})`), `${finish} in the migration`);
    assert.ok(page.includes(`['${MYTHIC_FINISHES[finish].name}', ${f.from}, ${f.run},`), `${finish} on the page`);
  }
});

test('a copy number reads as its finish', () => {
  assert.equal(mythicCopy(7).text, '07/50');
  assert.deepEqual([mythicCopy(76).name, mythicCopy(76).text], ['Wax Reflector', '01/10']);
  assert.deepEqual([mythicCopy(91).name, mythicCopy(91).text], ['One Take', '1/1']);
  assert.deepEqual([mythicCopy(1003).finish, mythicCopy(1003).number], ['dedicated', 3]);
  for (const n of [0, 92, 1000, undefined, null]) assert.equal(mythicCopy(n), null);
});

test('every Mythic has its page, its art and the same rules as the database', () => {
  for (const [id, m] of Object.entries(MYTHICS)) {
    assert.ok(existsSync(new URL(`../../public/mythics/${m.page}.html`, import.meta.url)), m.page);
    const row = sql.split('\n').find((l) => l.includes(`('${id}',`));
    assert.ok(row?.includes(m.opens) && row.includes(String(m.numbered)), id);
    assert.equal(row.includes('null, null'), !m.dedicated, id);
    if (m.dedicated) assert.ok(row.includes(`'${m.dedicated.song}'`));
    for (const n of [...(m.numbered ? [1, 51, 76, 86, 91] : []), ...(m.dedicated ? [1001] : [])]) assert.ok(existsSync(new URL(`../../public${mythicStill(id, n)}`, import.meta.url)), mythicStill(id, n));
  }
});

test('a full combo needs every note in the standard chart', () => {
  const notes = (song) => Number(new RegExp(`'${song}', (\\d+)`).exec(sql)[1]);
  assert.equal(notes('audius-timezone-kisses'), JSON.parse(read('public/data/gen1/charts/timezone-kisses.json')).notes.length);
  assert.equal(notes('day-009'), JSON.parse(read('public/data/songs/day-009.json')).notes.length);
});

test('levels find their Dedicated card, only once it is out', () => {
  const after = Date.parse('2027-01-01T00:00:01Z');
  assert.equal(dedicatedFor('audius-timezone-kisses_deluxe', after).to, 'Jessica');
  assert.equal(dedicatedFor('card-9', after).cardId, 'genone-9');
  assert.equal(dedicatedFor('day-205', after), null);
  assert.equal(dedicatedFor('day-009', after - 5000), null);
});
