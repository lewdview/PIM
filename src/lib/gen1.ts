/**
 * Gen 1: the same 365 songs as Gen 0 with a whole new set of cards.
 *
 *   card id     'genone-<day>'        (Gen 0 is 'card-<day>', Bombshells 'bombshell-<day>')
 *   weekly      'genone-901' is week 1's new song: past the 365, because it isn't one of them
 *   print run   'genone-<day>-<rarity>', its own count, never shared with Gen 0
 *   artwork     gen1_covers/<art>/day-001.jpg, listed in src/data/gen1_covers.json once it is live
 *   number      gen1/wk1/day1: its place in the Gen 1 year, not the song's day in the 365
 *
 * The id spells the number out because a lot of code reads the day as the first number in an id.
 * Songs come out in story order (src/data/gen1_episodes.json), starting Friday, Jan 1, 2027. Gen 0 cards stay as they are and stay in packs.
 * Keep the id and key rules in step with supabase/functions/vault-engine/gameLogic.ts.
 */
import gen1Covers from '../data/gen1_covers.json';
import episodes from '../data/gen1_episodes.json';
import { GEN1_SCHEDULE } from '../data/gen1Schedule';
import type { Rarity } from '../utils/rarity';
import { getDayIndex, getFeaturedDay } from '../utils/dayCalc';
import { STORAGE_BASE } from '../services/supabaseClient';

export type CardSet = 'gen-0' | 'bombshell' | 'gen-1';

const LAST_GEN0_DAY = 365;

/** True once Gen 1 cards are dropping. */
export function isGen1Live(index = getDayIndex()): boolean {
  return index > LAST_GEN0_DAY;
}

/** How many Gen 1 days are out: 0 before launch, then 1 to 365. */
export function getGen1Day(index = getDayIndex()): number {
  return Math.min(LAST_GEN0_DAY, Math.max(0, index - LAST_GEN0_DAY));
}

export function isGen1CardId(id: unknown): boolean {
  return /^genone-\d{1,3}$/.test(String(id ?? ''));
}

/** Works on a database row, an OwnedCard or a VaultCard. */
export function isGen1Card(card: any): boolean {
  if (!card) return false;
  return [card.card_id, card.cardId, card.card?.id, card.id].some(isGen1CardId);
}

/** Which set a card belongs to. The id decides for Gen 1; the caller knows about Bombshells. */
export function cardSetOf(card: any, isBombshell: boolean): CardSet {
  if (isGen1Card(card)) return 'gen-1';
  return isBombshell ? 'bombshell' : 'gen-0';
}

/** Id of today's free card. */
export function dailyCardId(index = getDayIndex()): string {
  return `${isGen1Live(index) ? 'genone' : 'card'}-${getFeaturedDay(index)}`;
}

// ── Numbers ─────────────────────────────────────────────────────────────
// Each day of the Gen 1 year has one number. On a Friday with a new song the number is the new
// song's, and the song from the 365 that shares the day takes a "b", like the other side of a single.

export interface Gen1Number { week: number; day: number; side: '' | 'b' }

/** Where a song from the 365 sits in the Gen 1 year. */
export function gen1Number(songDay: number): Gen1Number | null {
  if (songDay > WEEKLY_BASE) return { week: songDay - WEEKLY_BASE, day: (songDay - WEEKLY_BASE - 1) * 7 + 1, side: '' };
  const at = GEN1_SCHEDULE.indexOf(songDay);
  if (at < 0) return null;
  const week = Math.floor(at / 7) + 1;
  return { week, day: at + 1, side: at % 7 === 0 && gen1NewSong(week) ? 'b' : '' };
}

export interface NewSong {
  title: string; slug: string; audio?: string; seconds?: number; mood?: 'light' | 'dark';
  /** wide: art window on a Common. poster: Uncommon and Rare. legendary: 25:14, cut into ten. */
  art?: { wide: string; poster: string; legendary: string };
  /** The line under the rules on each card. */
  lines?: Partial<Record<Rarity, string>>;
}

const WEEKLY_BASE = 900;
export const weeklyCardId = (week: number) => `genone-${WEEKLY_BASE + week}`;

/** The weekly new song behind a card id or card day, if it is one. */
export function weeklySongOf(card: string | number): { week: number; song: NewSong } | null {
  const week = (typeof card === 'number' ? card : isGen1CardId(card) ? Number(card.slice(7)) : 0) - WEEKLY_BASE;
  const song = week > 0 ? gen1NewSong(week) : null;
  return song && { week, song };
}

/** This week's new song, once Gen 1 is out. */
export function currentWeeklySong(index = getDayIndex()): { week: number; song: NewSong } | null {
  const day = index - LAST_GEN0_DAY;
  return day < 1 ? null : weeklySongOf(WEEKLY_BASE + Math.floor((day - 1) / 7) + 1);
}

/** Fixed print runs. Keep in step with GEN1_SUPPLY in supabase/functions/vault-engine/gameLogic.ts. */
export const GEN1_SUPPLY: Record<Rarity, number> = { common: 1000, uncommon: 400, rare: 200, legendary: 50, mythic: 0 };

/** Which of the ten Legendary pieces a copy is: copy 7 is piece 7, copy 17 is piece 7 again. */
export const legendaryPiece = (edition: number | undefined) => ((Math.max(1, edition ?? 1) - 1) % 10) + 1;

/** A week's new song, once it has been announced. */
function gen1NewSong(week: number): NewSong | null {
  return (episodes as { week: number; newSong?: NewSong }[]).find((e) => e.week === week)?.newSong ?? null;
}

/** The number of a weekly new song, from its Audius slug. It comes out on the Friday. */
export function gen1WeeklyNumber(slug: string): Gen1Number | null {
  const week = episodes.findIndex((e) => 'newSong' in e && e.newSong?.slug === slug) + 1;
  return week > 0 ? { week, day: (week - 1) * 7 + 1, side: '' } : null;
}

/** A weekly new song's own Gen 1 master, once it is hosted. Until then it plays from Audius. */
export function gen1WeeklyAudio(slug: string): string | null {
  const n = gen1WeeklyNumber(slug);
  return (n && gen1NewSong(n.week)?.audio) ?? null;
}

/** "gen1/wk1/day1" */
export const gen1Code = (n: Gen1Number) => `gen1/wk${n.week}/day${n.day}${n.side}`;

/** "th3scr1b3's beyond 365 days of light and dark : timezone kisses : gen1/wk1/day1" */
export function gen1Label(title: string, n: Gen1Number): string {
  return `th3scr1b3's beyond 365 days of light and dark : ${title.toLowerCase()} : ${gen1Code(n)}`;
}

/** Id to use in song links and scores: those belong to the song, whichever set the card is from. */
export function songRouteId(cardId: string): string {
  const weekly = weeklySongOf(cardId);
  if (weekly) return `audius-${weekly.song.slug}`;
  return isGen1CardId(cardId) ? cardId.replace(/^genone-/, 'card-') : cardId;
}

/**
 * Each day can have three artworks, and the rarity decides which one a card shows:
 *   lb       letterbox vinyl scene   common (small, in the window), legendary (cut into ten)
 *   poster   the square poster       uncommon
 *   painted  the painted cover       rare
 * A day that has no artwork for a tier uses the poster.
 *
 *   story    a cover made for that day of the story. It never replaces the art above: everyone keeps the
 *            card they pulled and is owed a second, story-art card of the same rarity, free.
 *            Its file goes by the Gen 1 number: gen1_covers/story/day-004.jpg, or day-001b.jpg.
 */
export type Gen1Art = 'poster' | 'painted' | 'lb' | 'story';

const ART_BY_RARITY: Record<string, Gen1Art[]> = {
  common: ['lb', 'poster'],
  uncommon: ['poster'],
  rare: ['painted', 'poster'],
  legendary: ['lb', 'poster'],
  mythic: ['painted', 'poster'],
};

type CoverMap = Record<string, Gen1Art[]>;

/** Which of the live artworks a card of this rarity shows, or null if none is live yet. */
export function pickGen1Art(live: readonly Gen1Art[] | undefined, rarity?: string): Gen1Art | null {
  const wanted = ART_BY_RARITY[String(rarity || 'common').toLowerCase()] || ART_BY_RARITY.common;
  return wanted.find((art) => live?.includes(art)) ?? null;
}

/** The story cover for a song's day, once it is live. For the free second card, never for one already owned. */
export function getGen1StoryCoverUrl(day: number, covers = gen1Covers as CoverMap): string | null {
  const n = gen1Number(day);
  if (!n || !covers[String(day)]?.includes('story')) return null;
  return `${STORAGE_BASE}gen1_covers/story/day-${String(n.day).padStart(3, '0')}${n.side}.jpg`;
}

/** Gen 1 artwork for a card, or null while that day isn't live in src/data/gen1_covers.json. */
export function getGen1CoverUrl(day: number, rarity?: string, covers = gen1Covers as CoverMap): string | null {
  const art = pickGen1Art(covers[String(day)], rarity);
  return art ? `${STORAGE_BASE}gen1_covers/${art}/day-${String(day).padStart(3, '0')}.jpg` : null;
}

export function isGen1CoverUrl(url: string | null | undefined): boolean {
  return Boolean(url && url.includes('/gen1_covers/'));
}

/** Letterbox art is widescreen, so cards turn it on its side. Everything else is square. */
export function isGen1SquareCover(url: string | null | undefined): boolean {
  return isGen1CoverUrl(url) && !url!.includes('/gen1_covers/lb/');
}
