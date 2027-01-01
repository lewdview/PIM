/**
 * Gen 1 Mythics. Each song's Mythic is its own playable page in public/mythics, and comes in five numbered
 * finishes that say where the copy was found. A copy number says which: Wax Reflectors are 76 to 85 of the
 * song's Mythics, shown as 01/10 to 10/10. Dedicated cards start at 1001, in the order they were earned.
 *
 * To add one: a page and stills in public/mythics, a line below, and a row in the gen1_mythics table, which
 * decides when it opens. Keep the ranges in step with MYTHIC_FINISHES in vault-engine/gameLogic.ts, the
 * gen1_mythics migration and public/mythics/mythic.js.
 */

export type MythicFinish = 'daily' | 'free' | 'wax' | 'gold' | 'one_take' | 'dedicated';

export const MYTHIC_FINISHES: Record<MythicFinish, { name: string; from: number; run: number }> = {
  daily: { name: 'Daily', from: 0, run: 50 },
  free: { name: 'Free Pack', from: 50, run: 25 },
  wax: { name: 'Wax Reflector', from: 75, run: 10 },
  gold: { name: 'Hobby Gold', from: 85, run: 5 },
  one_take: { name: 'One Take', from: 90, run: 1 },
  dedicated: { name: 'Dedicated', from: 1000, run: Infinity },
};
/** Shown in the shop. The rolls are in vault-engine/gameLogic.ts (MYTHIC_CHANCE) and open_wax_foils(). */
export const MYTHIC_ODDS = { pack: '1 in 33', box: '1 in 10', daily: '1 in 20', foil: '1 in 100' };

interface MythicDesign { page: string; title: string; opens: string; numbered: boolean; dedicated?: { song: string; to: string } }
export const MYTHICS: Record<string, MythicDesign> = {
  'genone-901': { page: 'timezone-kisses', title: 'TimeZone Kisses', opens: '2027-01-01T00:00:00Z', numbered: true, dedicated: { song: 'audius-timezone-kisses', to: 'Jessica' } },
  'genone-205': { page: 'true-lies', title: 'True Lies', opens: '2027-01-01T00:00:00Z', numbered: true },
  'genone-9': { page: 'without-you', title: 'Without You', opens: '2027-01-01T00:00:00Z', numbered: false, dedicated: { song: 'day-009', to: 'my dad' } },
};

/** What a copy number means: its finish, and its number inside that finish. */
export function mythicCopy(edition: number | undefined | null): { finish: MythicFinish; name: string; number: number; text: string } | null {
  const n = Number(edition);
  const hit = (Object.entries(MYTHIC_FINISHES) as [MythicFinish, typeof MYTHIC_FINISHES[MythicFinish]][]).find(([, f]) => n > f.from && n <= f.from + f.run);
  if (!hit) return null;
  const [finish, f] = hit, number = n - f.from;
  return { finish, name: f.name, number, text: finish === 'dedicated' ? `#${number}` : `${String(number).padStart(String(f.run).length, '0')}/${f.run}` };
}

/** A Mythic's still picture, for lists and packs. */
export function mythicStill(cardId: string, edition?: number | null): string | null {
  const m = MYTHICS[cardId];
  if (!m) return null;
  const finish = mythicCopy(edition)?.finish ?? (m.numbered ? 'wax' : 'dedicated');
  return `/mythics/stills/${m.page}-${finish}.jpg`;
}

/** Its page, for this copy. `back` opens it already turned over; `live` is the card alone, playing its moment. */
export function mythicUrl(cardId: string, edition?: number | null, who?: string, view?: 'back' | 'live'): string | null {
  const m = MYTHICS[cardId];
  if (!m) return null;
  const q = new URLSearchParams({ ...(edition ? { n: String(edition) } : {}), ...(who ? { who } : {}), ...(view ? { [view]: '1' } : {}) });
  return `/mythics/${m.page}.html?${q}`;
}

/** The Dedicated card a level earns, once it's out. Works for Standard and Deluxe ids, and `card-9` for `day-009`. */
export function dedicatedFor(songId: string | undefined | null, now = Date.now()): { cardId: string; title: string; to: string } | null {
  const id = (songId ?? '').replace(/_deluxe$/, '').replace(/^(?:day|card)[-_]0*(\d{1,3})$/, (_, d) => `day-${d.padStart(3, '0')}`);
  const hit = Object.entries(MYTHICS).find(([, m]) => m.dedicated?.song === id && now >= Date.parse(m.opens));
  return hit ? { cardId: hit[0], title: hit[1].title, to: hit[1].dedicated!.to } : null;
}
