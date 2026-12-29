/**
 * wordChain.ts: the poem maker's lyrics and rules. A poem is a list of lyric lines, each joined to the one before by a
 * word both songs sing. Lines and the word index come from public/word_chain.json (scripts/build_word_chain.mjs).
 */
import { loadCatalog, type GameSong } from './api';
import { getMonthNumFromDay } from '../utils/dayCalc';

export interface ChainData {
  tracks: Record<string, [number, string][]>;
  index: Record<string, [number, number][]>;
  /** Word forms folded onto an index word ('dreaming' -> 'dream'). */
  alias?: Record<string, string>;
}
export interface ChainLink {
  day: number; line: number;
  /** The word that led here (none for the opening line). */
  via?: string;
}
export interface Lyrics { data: ChainData; songs: Map<number, GameSong> }

/** Keep only songs the loaded catalog has (live deploys list released days only), so every line belongs to a playable song. */
const onlyCatalog = (d: ChainData, days: Set<number>): ChainData => {
  if (!days.size) return d;
  const tracks = Object.fromEntries(Object.entries(d.tracks).filter(([day]) => days.has(Number(day))));
  const index: ChainData['index'] = {};
  for (const [w, hits] of Object.entries(d.index)) {
    const kept = hits.filter(([day]) => days.has(day));
    if (kept.length >= 2) index[w] = kept;
  }
  return { ...d, tracks, index };
};

let loading: Promise<Lyrics> | null = null;
export const loadLyrics = () => {
  loading ??= Promise.all([
    fetch('/word_chain.json').then((r) => { if (!r.ok) throw new Error(`word_chain.json ${r.status}`); return r.json() as Promise<ChainData>; }),
    loadCatalog(),
  ]).then(([d, catalog]) => {
    const songs = new Map(catalog.map((s) => [s.day, s]));
    return { data: onlyCatalog(d, new Set(songs.keys())), songs };
  }).catch((err) => { loading = null; throw err; });
  return loading;
};

// Same normalisation as norm() in scripts/lyricText.mjs, so tokens match the index.
const norm = (w: string) => w.toLowerCase().replace(/[’`]/g, "'").replace(/^[^a-z']+|[^a-z']+$/g, '').replace(/^'+|'+$/g, '')
  .replace(/^(\w{2,})in'$/, '$1ing');
/** The index word a lyric token hooks on. */
export const hookOf = (d: ChainData, tok: string) => { const w = norm(tok); return d.alias?.[w] ?? w; };
export const lineText = (d: ChainData, l: ChainLink) => d.tracks[l.day]?.[l.line]?.[1] ?? '';

const hooks = (d: ChainData, l: ChainLink) => new Set(lineText(d, l).split(/\s+/).map((t) => hookOf(d, t)));
/** Words in a line that another song sings too. */
export const linksIn = (d: ChainData, l: ChainLink) => new Set([...hooks(d, l)].filter((w) => d.index[w]?.some(([day]) => day !== l.day)));

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

/** A line in this song with at least two ways out, or null. */
export function openingLine(d: ChainData, day: number): ChainLink | null {
  const options = (d.tracks[day] ?? []).map((_, line) => ({ day, line })).filter((l) => linksIn(d, l).size >= 2);
  return options.length ? pick(options) : null;
}
export function startLine(d: ChainData, preferDay?: number): ChainLink {
  const days = Object.keys(d.tracks).map(Number);
  for (const day of [preferDay, pick(days), pick(days), pick(days)]) { const l = day ? openingLine(d, day) : null; if (l) return l; }
  return { day: days[0], line: 0 };
}

/** Follow a word to another song. New songs first, and usually another month, so a poem travels the year. */
export function followWord(d: ChainData, poem: ChainLink[], word: string): ChainLink | null {
  const from = poem[poem.length - 1], seen = new Set(poem.map((l) => l.day));
  const all = (d.index[word] ?? []).filter(([day]) => day !== from.day);
  if (!all.length) return null;
  const fresh = all.filter(([day]) => !seen.has(day)), pool = fresh.length ? fresh : all;
  const away = pool.filter(([day]) => getMonthNumFromDay(day) !== getMonthNumFromDay(from.day));
  const [day, line] = pick(away.length && Math.random() < 0.75 ? away : pool);
  return { day, line, via: word };
}

// A poem in a link: "64.12~152.3" is song and line, in order. The joining words are worked out again when it's opened.
export const poemCode = (poem: ChainLink[]) => poem.map((l) => `${l.day}.${l.line}`).join('~');
export function readPoem(d: ChainData, code: string | null): ChainLink[] {
  const out: ChainLink[] = [];
  for (const part of (code ?? '').split('~').slice(0, 24)) {
    const [day, line] = part.split('.').map(Number);
    if (!d.tracks[day]?.[line]) continue;
    const l: ChainLink = { day, line }, prev = out[out.length - 1];
    if (prev) { const mine = hooks(d, l); l.via = [...linksIn(d, prev)].find((w) => mine.has(w)); }
    out.push(l);
  }
  return out;
}
