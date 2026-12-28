/**
 * Live Audius data for the Audius section: th3Scr1b3's tracks and albums.
 *
 * Everything streams from Audius itself, so plays in PIM count as plays on
 * Audius. audius_map.json (from scripts/audius/sync_audius.mjs) says which
 * uploads are 365 days and which are Beyond 365; this file adds the live
 * parts: track ids for streaming, artwork and play counts.
 */
import audiusMap from '@/data/audius_map.json';
import beyondCovers from '@/data/beyond365_covers.json';
import { gen1Label, gen1WeeklyAudio, gen1WeeklyBpm, gen1WeeklyNumber } from '@/lib/gen1';
import type { GlobalTrack } from '@/store/useGlobalPlayer';
import type { GameSong } from '@/game/api';

const API = 'https://api.audius.co/v1';
const APP = 'PIM';
export const AUDIUS_HANDLE = audiusMap.handle;

export interface AudiusTrack {
  id: string;
  title: string;
  permalink: string;
  url: string;
  duration: number;
  plays: number;
  artwork: string | null;
  /** The 365 day this upload is, when it is one. */
  day: number | null;
}

export interface AudiusAlbum {
  id: string;
  name: string;
  permalink: string;
  url: string;
  artwork: string | null;
  trackCount: number;
  /** The album the owner officially published. */
  published: boolean;
}

interface MapEntry {
  permalink: string;
  title: string;
  duration: number;
  day: number | null;
  status: string;
}

const mapByPermalink = new Map<string, MapEntry>(
  (audiusMap.tracks as MapEntry[]).map((t) => [t.permalink.toLowerCase(), t]),
);

/** Beyond 365 uploads, in Audius order, from the generated map. */
export const BEYOND_365: MapEntry[] = (audiusMap.tracks as MapEntry[]).filter(
  (t) => t.status === 'beyond',
);

// Album order and display names. Audius spells the published one "Afterlfe".
const ALBUMS: { match: RegExp; name: string; published?: boolean }[] = [
  { match: /^afterl/i, name: 'Afterlife', published: true },
  { match: /^that one girl/i, name: 'That One Girl' },
  { match: /^against a wall/i, name: 'Against a Wall' },
];

/** A cover the owner made for a Beyond 365 track, keyed by permalink. */
export function getBeyondCover(permalink: string): string | null {
  return (beyondCovers as Record<string, string>)[permalink] ?? null;
}

export function streamUrl(trackId: string): string {
  return `${API}/tracks/${encodeURIComponent(trackId)}/stream?app_name=${APP}`;
}

async function get<T>(path: string): Promise<T> {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API}${path}${sep}app_name=${APP}`);
  if (!res.ok) throw new Error(`Audius ${res.status}`);
  const body = await res.json();
  return body.data as T;
}

function toTrack(t: any): AudiusTrack {
  const permalink: string = t.permalink ?? '';
  const mapped = mapByPermalink.get(permalink.toLowerCase());
  return {
    id: t.id,
    title: t.title,
    permalink,
    url: `https://audius.co${permalink}`,
    duration: t.duration ?? 0,
    plays: t.play_count ?? 0,
    artwork: t.artwork?.['480x480'] ?? t.artwork?.['150x150'] ?? null,
    day: mapped?.status === 'matched' ? mapped.day : null,
  };
}

let tracksPromise: Promise<AudiusTrack[]> | null = null;

/** Every public th3Scr1b3 track, fetched once per session. */
export function fetchAudiusTracks(): Promise<AudiusTrack[]> {
  if (!tracksPromise) {
    tracksPromise = (async () => {
      const out: AudiusTrack[] = [];
      for (let offset = 0; offset < 1000; offset += 100) {
        const page = await get<any[]>(
          `/users/handle/${AUDIUS_HANDLE}/tracks?limit=100&offset=${offset}`,
        );
        if (!page?.length) break;
        out.push(...page.map(toTrack));
        if (page.length < 100) break;
      }
      return out;
    })().catch((err) => {
      tracksPromise = null;
      throw err;
    });
  }
  return tracksPromise;
}

let albumsPromise: Promise<AudiusAlbum[]> | null = null;

/** The three albums, published one first. */
export function fetchAudiusAlbums(): Promise<AudiusAlbum[]> {
  if (!albumsPromise) {
    albumsPromise = get<any[]>(`/users/handle/${AUDIUS_HANDLE}/albums`)
      .then((list) => {
        const albums: AudiusAlbum[] = [];
        for (const def of ALBUMS) {
          const a = (list ?? []).find((x) => def.match.test(x.playlist_name ?? ''));
          if (!a || a.is_private) continue;
          albums.push({
            id: a.id,
            name: def.name,
            permalink: a.permalink,
            url: `https://audius.co${a.permalink}`,
            artwork: a.artwork?.['480x480'] ?? a.artwork?.['150x150'] ?? null,
            trackCount: a.track_count ?? 0,
            published: Boolean(def.published),
          });
        }
        return albums;
      })
      .catch((err) => {
        albumsPromise = null;
        throw err;
      });
  }
  return albumsPromise;
}

const albumTracks = new Map<string, Promise<AudiusTrack[]>>();

export function fetchAlbumTracks(albumId: string): Promise<AudiusTrack[]> {
  let p = albumTracks.get(albumId);
  if (!p) {
    p = get<any[]>(`/playlists/${encodeURIComponent(albumId)}/tracks`)
      .then((list) => (list ?? []).filter((t) => t.is_streamable !== false).map(toTrack))
      .catch((err) => {
        albumTracks.delete(albumId);
        throw err;
      });
    albumTracks.set(albumId, p);
  }
  return p;
}

// Each Audius track gets a stable negative "day" so the global player, which
// tells tracks apart by day, never confuses one with a 365 song.
function playerKey(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return -(Math.abs(h) % 1_000_000_000) - 1;
}

export function toGlobalTrack(t: AudiusTrack, cover?: string | null): GlobalTrack {
  return {
    id: `audius-${t.id}`,
    title: t.title,
    artist: AUDIUS_HANDLE,
    audioUrl: streamUrl(t.id),
    coverUrl: cover ?? t.artwork ?? '/data/covers/default.jpg',
    day: playerKey(t.id),
    rarity: 'common',
    source: 'audius',
    externalUrl: t.url,
  };
}

export function formatPlays(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// ── Playing Beyond 365 tracks in PIM ────────────────────────────────────
// A Beyond 365 track's game id is "audius-<slug>", from its permalink
// (/th3Scr1b3/success -> audius-success). Scores and leaderboards key on it,
// and supabase song_max_scores lists each one so runs can be submitted.

const SONG_PREFIX = 'audius-';
const DELUXE_SUFFIX = /_deluxe$/;

export function isAudiusSongId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith(SONG_PREFIX));
}

export function audiusSongId(permalink: string): string {
  return SONG_PREFIX + (permalink.split('/').pop() ?? '').toLowerCase();
}

/** The Beyond 365 track a game id names, if it names one. */
export function beyondEntryForSongId(id: string): MapEntry | null {
  if (!isAudiusSongId(id)) return null;
  const base = id.toLowerCase().replace(DELUXE_SUFFIX, '');
  return BEYOND_365.find((b) => audiusSongId(b.permalink) === base) ?? null;
}

type BakedChart = Pick<GameSong, 'notes' | 'bpm' | 'duration'> & Required<Pick<GameSong, 'stages' | 'chartVersion'>>;

/** A Gen 1 weekly song's baked chart. Null when it can't be read; gameplay then forges one. */
async function fetchWeeklyChart(slug: string, deluxe: boolean): Promise<BakedChart | null> {
  try {
    const res = await fetch(`/data/gen1/charts/${slug}${deluxe ? '_deluxe' : ''}.json`);
    // A missing file can come back as the app's own page, which fails to parse.
    const chart = res.ok ? ((await res.json()) as BakedChart) : null;
    return chart && Array.isArray(chart.notes) && chart.notes.length > 0 ? chart : null;
  } catch {
    return null;
  }
}

/**
 * A playable song for a Beyond 365 game id. Gen 1 weekly songs come with baked
 * Standard and Deluxe charts, so everyone plays the same one. The rest have no
 * baked notes: gameplay forges a Chart Master chart from the audio on load.
 */
export async function getAudiusGameSong(id: string): Promise<GameSong | null> {
  const entry = beyondEntryForSongId(id);
  if (!entry) return null;
  const slug = audiusSongId(entry.permalink).slice(SONG_PREFIX.length);
  const deluxe = DELUXE_SUFFIX.test(id);
  const weeklyBpm = gen1WeeklyBpm(slug);
  if (deluxe && !weeklyBpm) return null;
  const [tracks, chart] = await Promise.all([fetchAudiusTracks(), weeklyBpm ? fetchWeeklyChart(slug, deluxe) : null]);
  const live = tracks.find((t) => t.permalink.toLowerCase() === entry.permalink.toLowerCase());
  if (!live) return null;
  const number = gen1WeeklyNumber(slug);
  return {
    id: audiusSongId(entry.permalink) + (deluxe ? '_deluxe' : ''),
    day: 0,
    date: '',
    title: deluxe ? `${live.title} (Deluxe)` : live.title,
    artist: AUDIUS_HANDLE,
    bpm: weeklyBpm ?? 120,
    duration: chart?.duration || live.duration || entry.duration,
    mood: 'dark',
    valence: 0.5,
    moodTags: [],
    description: number ? gen1Label(live.title, number) : 'Beyond 365, streamed from Audius',
    audioUrl: gen1WeeklyAudio(slug) ?? streamUrl(live.id),
    coverArt: getBeyondCover(live.permalink) ?? live.artwork,
    notes: chart?.notes ?? [],
    ...(chart ? { stages: chart.stages, chartVersion: chart.chartVersion } : {}),
    key: '',
    genre: [],
    // Deluxe: two levels up with elite timing, like every other Deluxe chart.
    ...(deluxe ? { deluxe: true, timingProfile: 'elite' as const, difficultyLevel: 7 } : { difficultyLevel: 5 }),
  };
}
