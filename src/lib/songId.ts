/**
 * The one place that reads a song id.
 *
 *   day-014, card-14, day-014_deluxe   a 365 song
 *   aud-<track id>[_deluxe]            a weekly contest song (another artist)
 *   audius-<slug>                      a Beyond 365 song
 *
 * Audius track ids often end in digits ("aud-ZRRBr6"), so never pull a day out
 * of an id with a loose /\d+$/ match. Use parseSongId or songIdDay. The database
 * applies the same rule in public.song_id_day().
 */
export type ParsedSongId =
  | { kind: 'day'; day: number; deluxe: boolean; baseId: string }
  | { kind: 'contest'; trackId: string; deluxe: boolean; baseId: string }
  | { kind: 'beyond'; slug: string; deluxe: false; baseId: string }
  | { kind: 'other'; deluxe: boolean; baseId: string };

export function parseSongId(id: unknown): ParsedSongId {
  const raw = typeof id === 'string' ? id.trim() : '';
  const deluxe = /_deluxe$/i.test(raw);
  const baseId = raw.replace(/_deluxe$/i, '');

  const dayMatch = baseId.match(/^(?:day|card)[-_]0*(\d{1,3})$/i);
  if (dayMatch) {
    const day = Number(dayMatch[1]);
    if (day >= 1 && day <= 366) return { kind: 'day', day, deluxe, baseId };
  }
  const contest = baseId.match(/^aud-([A-Za-z0-9]{1,32})$/);
  if (contest) return { kind: 'contest', trackId: contest[1], deluxe, baseId };
  if (/^audius-./.test(raw)) return { kind: 'beyond', slug: raw.slice('audius-'.length), deluxe: false, baseId: raw };
  return { kind: 'other', deluxe, baseId };
}

/** The 365 day a song id names, or null when it isn't a 365 song. */
export function songIdDay(id: unknown): number | null {
  const p = parseSongId(id);
  return p.kind === 'day' ? p.day : null;
}
