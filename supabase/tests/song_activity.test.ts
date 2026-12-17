import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSongId, songIdDay } from '../../src/lib/songId.ts';

test('365 ids give their day, Deluxe included', () => {
  for (const [id, day] of [['day-014', 14], ['card-351', 351], ['day-351_deluxe', 351], ['day-366', 366]] as const) {
    assert.equal(songIdDay(id), day);
  }
});

test('Audius ids never give a day, whatever digits they hold', () => {
  for (const id of ['aud-ZRRBr6', 'aud-8OBQ4Y9', 'aud-J7Xb000', 'aud-QV1m13', 'aud-123', 'audius-deadly', 'audius-song-12']) {
    assert.equal(songIdDay(id), null, id);
  }
});

test('contest and Beyond 365 ids are told apart', () => {
  assert.deepEqual(parseSongId('aud-ZRRBr6_deluxe'), { kind: 'contest', trackId: 'ZRRBr6', deluxe: true, baseId: 'aud-ZRRBr6' });
  assert.equal(parseSongId('audius-deadly').kind, 'beyond');
  for (const id of ['', null, undefined, 'day-000', 'day-999', 'tutorial']) assert.equal(parseSongId(id).kind, 'other');
});
