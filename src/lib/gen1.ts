/**
 * Gen 1: the same 365 songs as Gen 0 with a whole new set of cards.
 *
 *   card id     'genone-<day>'        (Gen 0 is 'card-<day>', Bombshells 'bombshell-<day>')
 *   print run   'genone-<day>-<rarity>', its own count, never shared with Gen 0
 *   artwork     gen1_covers/<art>/day-001.jpg, listed in src/data/gen1_covers.json once it is live
 *
 * The id spells the number out because a lot of code reads the day as the first number in an id.
 * Day 1 of Gen 1 is the day after day 365. Gen 0 cards stay as they are and stay in packs.
 * Keep the id and key rules in step with supabase/functions/vault-engine/gameLogic.ts.
 */
import gen1Covers from '../data/gen1_covers.json';
import { getDayIndex, getFeaturedDay } from '../utils/dayCalc';
import { STORAGE_BASE } from '../services/supabaseClient';

export type CardSet = 'gen-0' | 'bombshell' | 'gen-1';

const LAST_GEN0_DAY = 365;

/** True once Gen 1 cards are dropping. */
export function isGen1Live(index = getDayIndex()): boolean {
  return index > LAST_GEN0_DAY;
}

/** Newest Gen 1 day that is out: 0 before launch, then 1 to 365. */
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

/** Id to use in song links and scores: those belong to the song, whichever set the card is from. */
export function songRouteId(cardId: string): string {
  return isGen1CardId(cardId) ? cardId.replace(/^genone-/, 'card-') : cardId;
}

/**
 * Each day can have three artworks, and the rarity decides which one a card shows:
 *   poster   the Fillmore poster            common, uncommon
 *   painted  the painted cover, easter eggs  rare
 *   lb       letterbox vinyl scene, most eggs  legendary, mythic
 * A day that has no artwork for a tier uses the one before it.
 */
export type Gen1Art = 'poster' | 'painted' | 'lb';

const ART_BY_RARITY: Record<string, Gen1Art[]> = {
  common: ['poster'],
  uncommon: ['poster'],
  rare: ['painted', 'poster'],
  legendary: ['lb', 'painted', 'poster'],
  mythic: ['lb', 'painted', 'poster'],
};

type CoverMap = Record<string, Gen1Art[]>;

/** Which of the live artworks a card of this rarity shows, or null if none is live yet. */
export function pickGen1Art(live: readonly Gen1Art[] | undefined, rarity?: string): Gen1Art | null {
  const wanted = ART_BY_RARITY[String(rarity || 'common').toLowerCase()] || ART_BY_RARITY.common;
  return wanted.find((art) => live?.includes(art)) ?? null;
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
