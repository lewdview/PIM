/**
 * recordData.ts: the shop's record. The 365 songs are cut as one spiral of 12 turns, a turn for each month,
 * January on the outside. A place on it is `t`: whole turns are the month, the rest is how far through it.
 */
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../../services/supabaseClient';
import { fetchAllCards, type OwnedCard, type VaultCard } from '../../../services/vaultService';
import { dayFromSongId } from '../../../lib/deluxe';
import type { Rarity } from '../../../utils/rarity';

export const TAU = Math.PI * 2;
export const RIM = 0.955;
export const TURN = 0.046;
export const LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STARTS = LENGTHS.map((_, m) => LENGTHS.slice(0, m).reduce((a, b) => a + b, 0) + 1);

export const RARITY_INK: Record<Rarity, string> = { common: '#f6ecd6', uncommon: '#2cc8ff', rare: '#45e534', legendary: '#ffb400', mythic: '#cf7bff' };
const RANK: Record<string, number> = { common: 0, uncommon: 1, rare: 2, legendary: 3, mythic: 4 };

export const monthOf = (day: number) => { let m = 11; while (m > 0 && STARTS[m] > day) m--; return m; };
/** Where a day starts and ends on the spiral. */
export const span = (day: number): [number, number] => { const m = monthOf(day), d = day - STARTS[m]; return [m + d / LENGTHS[m], m + (d + 1) / LENGTHS[m]]; };
export const dayAt = (t: number) => { const x = ((t % 12) + 12) % 12, m = Math.min(11, Math.floor(x)); return STARTS[m] + Math.min(LENGTHS[m] - 1, Math.floor((x - m) * LENGTHS[m])); };
export const radiusAt = (t: number) => RIM - t * TURN;
export const daysIn = (m: number) => Array.from({ length: LENGTHS[m] }, (_, i) => STARTS[m] + i);
export const dateOf = (day: number) => `${MONTHS[monthOf(day)]} ${day - STARTS[monthOf(day)] + 1}`;

export interface Play { day: number; accuracy: number; at: string }
export interface SongPlays { best: number; count: number }

export function useSongs() {
  const [songs, setSongs] = useState<Map<number, VaultCard>>(new Map());
  useEffect(() => {
    let live = true;
    fetchAllCards().then((all) => {
      if (!live) return;
      const map = new Map<number, VaultCard>();
      for (const c of all) if (c.day >= 1 && c.day <= 365 && !map.has(c.day)) map.set(c.day, c);
      setSongs(map);
    }).catch(() => { /* titles fall back to the date */ });
    return () => { live = false; };
  }, []);
  return songs;
}

/** This player's runs, newest first. `failed` means they couldn't be read, not that there are none. */
export function usePlays(userId: string | undefined) {
  const [plays, setPlays] = useState<Play[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!userId) { setPlays([]); return; }
    let live = true;
    setPlays(null); setFailed(false);
    supabase.from('gameplay_records').select('song_id, accuracy, timestamp').eq('user_id', userId)
      .order('timestamp', { ascending: false }).limit(1000)
      .then(({ data, error }) => {
        if (!live) return;
        if (error) { console.warn('[record] plays failed:', error.message); setFailed(true); setPlays([]); return; }
        setPlays((data ?? []).flatMap((r: any) => {
          const day = dayFromSongId(r.song_id);
          return day && day <= 365 ? [{ day, accuracy: Number(r.accuracy) || 0, at: r.timestamp }] : [];
        }));
      });
    return () => { live = false; };
  }, [userId]);
  const songs = useMemo(() => {
    const map = new Map<number, SongPlays>();
    for (const p of plays ?? []) { const s = map.get(p.day) ?? { best: 0, count: 0 }; map.set(p.day, { best: Math.max(s.best, p.accuracy), count: s.count + 1 }); }
    return map;
  }, [plays]);
  return { plays, songs, failed };
}

/** Best rarity owned for each day, in one card set. */
export function ownedDays(collection: OwnedCard[], set: 'gen-0' | 'bombshell' | 'gen-1') {
  const map = new Map<number, Rarity>();
  for (const c of collection) {
    if (!c?.card || c.card.day < 1 || c.card.day > 365) continue;
    const s = c.cardSet === 'bombshell' || c.cardSet === 'gen-1' ? c.cardSet : 'gen-0';
    if (s !== set) continue;
    const had = map.get(c.card.day);
    if (!had || RANK[c.card.rarity] > RANK[had]) map.set(c.card.day, c.card.rarity as Rarity);
  }
  return map;
}
