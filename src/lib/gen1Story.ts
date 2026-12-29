/**
 * gen1Story.ts: Gen 1's weekly story. 52 episodes in four acts, from Bryan's story map: titles and story lines are in
 * src/data/gen1_story.json, songs are in gen1_episodes.json. A week starts on Friday with a new song (or a song from the
 * 365 when there isn't one), and Monday to Thursday carry the story. The weekend sits outside it.
 */
import data from '../data/gen1_story.json';
import episodes from '../data/gen1_episodes.json';
import { GEN1_LAUNCH, getDayIndex } from '../utils/dayCalc';
import { dayRouteId, getGen1CoverUrl, getGen1Day, weeklyCardId, weeklySongOf } from './gen1';

export interface StoryWeek { week: number; title: string; beat: string; warning?: string }
export interface StorySong {
  /** Which day of the week it opens: 0 is Friday. */
  slot: number; day: string; weekend: boolean; open: boolean;
  /** The song's day in the 365, or null for the week's new song. */
  song: number | null; title: string | null; cover: string | null; route: string;
}

const DAY = 86_400_000;
const DAYS = ['Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
const WEEKS = data.weeks as StoryWeek[];
export const ACTS = data.acts;
export const WEEK_COUNT = WEEKS.length;

export const getStoryWeek = (week: number): StoryWeek | null => WEEKS[week - 1] ?? null;
export const actOf = (week: number) => ACTS.find((a) => week >= a.from && week <= a.to) ?? ACTS[ACTS.length - 1];

/** The week that's on now; 0 before Gen 1 opens. Stays on the last week once the year is done. */
export const storyWeekNow = (index = getDayIndex()) => { const d = getGen1Day(index); return d < 1 ? 0 : Math.min(WEEK_COUNT, Math.floor((d - 1) / 7) + 1); };

/** The calendar date a week starts on, as a Friday. */
export const weekDate = (week: number) => new Date(2027, 0, 1 + (week - 1) * 7);

/** When week 1 opens, in the player's own time. */
export const opensText = () => new Date(GEN1_LAUNCH).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** What the menu says about the story today. */
export function storyNow() {
  const week = storyWeekNow();
  if (!week) return { open: false, title: 'A story every week', line: `Told in songs. The first episode opens ${opensText()}.` };
  const w = getStoryWeek(week)!;
  return { open: true, title: `Week ${week}: ${w.title}`, line: w.beat };
}

/** A week's seven songs, Friday first, and the 365 song on the back of a new Friday song. */
export function storySongs(week: number, titles: Map<number, string>, index = getDayIndex()): { songs: StorySong[]; flip: StorySong | null } {
  const e = episodes.find((x) => x.week === week)!;
  const today = getGen1Day(index), first = (week - 1) * 7 + 1;
  const isNew = weeklySongOf(weeklyCardId(week))?.song ?? null;
  const at = (song: number, slot: number): StorySong => ({
    slot, day: DAYS[slot], weekend: slot === 1 || slot === 2, open: today >= first + slot,
    song, title: titles.get(song) ?? null, cover: getGen1CoverUrl(song, 'uncommon'), route: dayRouteId(song),
  });
  const friday = at(e.friday, 0);
  const lead: StorySong = isNew ? { ...friday, song: null, title: isNew.title, cover: isNew.art?.poster ?? null, route: `audius-${isNew.slug}` } : friday;
  return { songs: [lead, ...e.weekend.map((d, i) => at(d, i + 1)), ...e.story.map((d, i) => at(d, i + 3))], flip: isNew ? friday : null };
}

export const daysUntil = (week: number, now = Date.now()) => Math.max(0, Math.ceil((weekDate(week).getTime() - now) / DAY));
