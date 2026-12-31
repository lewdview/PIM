/**
 * roomData.ts: turns the player's real cards, this week's story and the packs waiting to be opened into what the
 * first-person room draws. Nothing in here talks to the server.
 */
import type { OwnedCard, VaultCard } from '../services/vaultService';
import songCatalog from '../data/song_catalog.json';
import episodes from '../data/gen1_episodes.json';
import { GEN1_SCHEDULE } from '../data/gen1Schedule';
import { getCardSupplyCap, type Rarity } from '../utils/rarity';
import { GEN1_LAUNCH, getMonthFromDay } from '../utils/dayCalc';
import { copyLabel, getGen1CoverUrl, getGen1Day, gen1Number, isBoxTopper, isGen1Card, isGen1Live, songRouteId, weeklySongOf, type NewSong } from '../lib/gen1';
import { mythicStill } from '../lib/gen1Mythics';
import type { FoilPrize } from '../lib/waxFoils';
import { parseSongId } from '../lib/songId';

export type RoomSet = 'gen-1' | 'gen-0' | 'bombshell';

export interface RoomCard {
  /** The copy's id in the collection. */
  id: string;
  cardId: string;
  /** Song to play when the card goes in the PIM. */
  songId: string;
  set: RoomSet;
  /** Pocket it belongs in. */
  key: string;
  title: string;
  rarity: Rarity;
  /** Copy number and print run. The run is Infinity when there isn't one. */
  no: number;
  run: number;
  copyText: string;
  art: string;
  /** Square sleeve art: the record's label, and the level's colours. */
  sleeve: string;
  still: string | null;
  topper: boolean;
  dark: boolean;
  corner: string;
  line?: string;
  foot: string;
  audio: string;
  /** Lent for the day, not owned. */
  loan?: boolean;
}

export interface Pocket { key: string; mark: string; name: string; }
export interface BinderPage { label: string; title: string; pockets: Pocket[]; }
export interface WallSong { songId: string; title: string; art: string; }

const DAY = 86_400_000;
const titles = new Map((songCatalog as { day: number; title: string; coverArt?: string }[]).map((s) => [s.day, s]));
const pad = (d: number) => String(d).padStart(3, '0');
export const shortTitle = (t: string) => t.replace(/ from the album.*| feat.*| by (?:Zillick|Karl).*| \(.*/i, '');

/** The week the story is on: 1 before launch. */
export const storyWeek = () => Math.max(1, Math.ceil(getGen1Day() / 7));
const newSong = (week: number) => (episodes as { week: number; title?: string; newSong?: NewSong }[]).find((e) => e.week === week)?.newSong ?? null;
const weekTitle = (week: number) => (episodes as { week: number; title?: string }[]).find((e) => e.week === week)?.title ?? '';
/** "FRI JAN 8": the day a week's new song comes out. The day turns at 00:00 UTC, so this is Tucson's Friday. */
export const weekOpens = (week: number) => new Date(GEN1_LAUNCH + (week - 1) * 7 * DAY + DAY / 2).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(',', '').toUpperCase();

function songOf(cardId: string, day: number): string {
  const route = songRouteId(cardId);
  if (route.startsWith('audius-')) return route;
  const p = parseSongId(route);
  return `day-${pad(p.kind === 'day' ? p.day : day)}`;
}

function pocketOf(cardId: string, day: number, rarity: Rarity, set: RoomSet): string {
  if (set !== 'gen-1') return `${set}:${day}`;
  const n = gen1Number(day);
  if (rarity === 'mythic') return `mythic:${n?.week ?? 0}`;
  return weeklySongOf(cardId) ? `week:${n?.week ?? 0}` : `gen-1:${day}`;
}

function build(cardId: string, card: VaultCard, copy: { id: string; edition?: number; run: number; set: RoomSet }): RoomCard {
  const { set, run } = copy, weekly = weeklySongOf(cardId), n = set === 'gen-1' ? gen1Number(card.day) : null, topper = set === 'gen-1' && isBoxTopper(card.day);
  const secs = weekly?.song.seconds;
  return {
    id: copy.id, cardId, set, topper, rarity: card.rarity,
    songId: songOf(cardId, card.day), key: pocketOf(cardId, card.day, card.rarity, set), title: card.title,
    no: copy.edition ?? 0, run, copyText: copyLabel({ ...card, id: cardId } as VaultCard, copy.edition, run),
    art: card.coverUrl,
    sleeve: weekly?.song.art?.poster ?? (set === 'gen-1' ? getGen1CoverUrl(card.day, card.rarity === 'rare' ? 'rare' : 'uncommon') : null) ?? card.coverUrl,
    still: card.rarity === 'mythic' ? mythicStill(cardId, copy.edition) : null,
    dark: card.mood === 'dark',
    corner: topper && weekly ? weekOpens(weekly.week).slice(4) : secs ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : card.tempo ? `${Math.round(card.tempo)} BPM` : '',
    line: topper ? 'Early. Only ten exist.' : weekly?.song.lines?.[card.rarity],
    foot: n ? `GEN 1 · WK ${n.week} · DAY ${n.day}${n.side.toUpperCase()}` : `${set === 'bombshell' ? 'BOMBSHELL' : 'GEN 0'} · DAY ${card.day}`,
    audio: weekly?.song.audio ?? card.audioUrl,
  };
}

/** A card the player owns. */
export function toRoomCard(o: OwnedCard): RoomCard {
  const set: RoomSet = isGen1Card(o) ? 'gen-1' : o.cardSet === 'bombshell' || o.cardId.startsWith('bombshell-') ? 'bombshell' : 'gen-0';
  return build(o.cardId, { ...o.card, cardSet: set }, { id: o.id, edition: o.edition, run: getCardSupplyCap({ ...o.card, id: o.cardId }), set });
}

/** Today's song as a card on loan, so there is always something to put in the PIM. */
export function loanCard(cardId: string, card: VaultCard): RoomCard {
  const set: RoomSet = isGen1Card({ card_id: cardId }) ? 'gen-1' : 'gen-0';
  return { ...build(cardId, card, { id: 'loan', run: Infinity, set }), copyText: 'On loan today', loan: true };
}

const title = (day: number) => shortTitle(titles.get(day)?.title ?? `Day ${day}`);

/** The binder's three sections. Gen 1 is a story week to a page: seven days, the Friday song and the Mythic. */
export function binderSections(): Record<RoomSet, BinderPage[]> {
  const now = getGen1Day() > 0 ? storyWeek() : 0;
  const weeks = Array.from({ length: 52 }, (_, i): BinderPage => {
    const week = i + 1, song = week <= now ? newSong(week) : null;
    return { label: `WEEK ${week}`, title: week <= Math.max(1, now) ? weekTitle(week) : '', pockets: [
      ...GEN1_SCHEDULE.slice(i * 7, i * 7 + 7).map((d, k) => ({ key: `gen-1:${d}`, mark: String(i * 7 + k + 1), name: title(d) })),
      { key: `week:${week}`, mark: 'FRI', name: song?.title ?? 'New song' }, { key: `mythic:${week}`, mark: '?', name: 'Mythic' },
    ] };
  });
  const days = (set: RoomSet) => Array.from({ length: Math.ceil(365 / 9) }, (_, i): BinderPage => {
    const first = i * 9 + 1, last = Math.min(365, first + 8);
    return { label: `DAYS ${first}–${last}`, title: getMonthFromDay(first), pockets: Array.from({ length: last - first + 1 }, (_, k) => ({ key: `${set}:${first + k}`, mark: String(first + k), name: title(first + k) })) };
  });
  return { 'gen-1': weeks, 'gen-0': days('gen-0'), bombshell: days('bombshell') };
}

/** The eight songs whose records hang on the wall: this week's new one and its seven days. */
export function wallSongs(): WallSong[] {
  const week = storyWeek(), song = newSong(week), days = GEN1_SCHEDULE.slice((week - 1) * 7, week * 7);
  return [...(song ? [{ songId: `audius-${song.slug}`, title: song.title, art: song.art?.poster ?? '' }] : []), ...days.map((d) => ({ songId: `day-${pad(d)}`, title: title(d), art: getGen1CoverUrl(d, 'uncommon') ?? titles.get(d)?.coverArt ?? '' }))].slice(0, 8);
}

/** What the board says when nothing is going on. Two-part lines sit left and right; a * lights them. */
export function boardIdle(cards: RoomCard[], packs: number, last: { title: string; acc: number } | null): (string | [string, string])[] {
  const week = storyWeek(), found = new Set(cards.map((c) => c.songId)).size;
  return [
    [isGen1Live() ? `Week ${week}` : 'Gen 1 starts', `*${isGen1Live() ? weekTitle(week) || 'Gen 1' : new Date(GEN1_LAUNCH).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric' }).replace(',', '')}`],
    ['Songs found', String(found)], ['Packs to open', String(packs)], ['Next song', weekOpens(isGen1Live() ? week + 1 : 1)],
    last ? [shortTitle(last.title), `*${last.acc.toFixed(1)}%`] : '*No scores yet',
  ];
}

/** Sparks a foil prize paid, to pour into the jar. The server has already added them. */
export const prizeSparks = (p: FoilPrize) => ({ sparks: 100, level_up: 150, pick_day: 275, claw: 0, one_take: 0 })[p];

// ── Best runs ───────────────────────────────────────────────────────────────
// Kept on this device, apart from the main game's scores: cutting notes is a different skill from tapping
// them, and hands in a headset are different again from keys on a screen.
export interface Best { acc: number; score: number; combo: number }
export type Played = 'hands' | 'keys';
const BEST_KEY = 'pim_room_best';
type Bests = Record<Played, Record<string, Best>> & { last?: { title: string; acc: number } };

export function loadBests(): Bests {
  try { return { hands: {}, keys: {}, ...JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}') }; } catch { return { hands: {}, keys: {} }; }
}
export function saveRun(how: Played, songId: string, songTitle: string, run: Best): { bests: Bests; isBest: boolean; before?: Best } {
  const bests = loadBests(), before = bests[how][songId], isBest = !before || run.acc > before.acc;
  if (isBest) bests[how][songId] = run;
  bests.last = { title: songTitle, acc: run.acc };
  try { localStorage.setItem(BEST_KEY, JSON.stringify(bests)); } catch { /* it still shows until the page closes */ }
  return { bests, isBest, before };
}
export const metalOf = (acc: number) => (acc >= 93 ? 'gold' : acc >= 80 ? 'silver' : 'black');
