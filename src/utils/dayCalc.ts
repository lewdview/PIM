// Day calculation logic — Day 1 = January 1, 2026
import { GEN1_SCHEDULE } from '../data/gen1Schedule.ts';

const EPOCH = new Date('2026-01-01T00:00:00');

const MONTHS = [
  { name: 'january', start: 1, end: 31 },
  { name: 'february', start: 32, end: 59 },
  { name: 'march', start: 60, end: 90 },
  { name: 'april', start: 91, end: 120 },
  { name: 'may', start: 121, end: 151 },
  { name: 'june', start: 152, end: 181 },
  { name: 'july', start: 182, end: 212 },
  { name: 'august', start: 213, end: 243 },
  { name: 'september', start: 244, end: 273 },
  { name: 'october', start: 274, end: 304 },
  { name: 'november', start: 305, end: 334 },
  { name: 'december', start: 335, end: 365 },
] as const;

/** Gen 1 opens everywhere at once: 5 PM in Tucson on Dec 31, 2026. */
export const GEN1_LAUNCH = Date.parse('2027-01-01T00:00:00Z');

/**
 * Days since the epoch, uncapped (keeps counting past day 365). Rolls over at local midnight,
 * except into Gen 1 (day 366), which starts for everyone at the launch moment.
 */
export function getDayIndex(now = Date.now()): number {
  const index = Math.floor((now - EPOCH.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return now < GEN1_LAUNCH ? Math.min(365, index) : Math.max(366, index);
}

/** The day whose song and card are featured. After day 365 the songs follow the Gen 1 story. */
export function getFeaturedDay(index = getDayIndex()): number {
  return index <= 365 ? Math.max(1, index) : GEN1_SCHEDULE[(index - 366) % 365];
}

/**
 * The day index a card's day stands for when it is claimed as a daily card, or null if it
 * isn't today's. Yesterday and tomorrow count, since the server runs on UTC.
 */
export function getDailyClaimIndex(day: number, index = getDayIndex()): number | null {
  return [index, index - 1, index + 1].find((i) => i >= 1 && (i <= 365 || index > 365) && getFeaturedDay(i) === day) ?? null;
}

/** Newest day that is out. Stays at 365 once the year is done: for daily limits use getDayIndex. */
export function getCurrentDay(): number {
  const now = new Date();
  const diff = now.getTime() - EPOCH.getTime();
  const day = Math.floor(diff / (1000 * 60 * 60 * 24)) + 1;
  return Math.max(1, Math.min(365, day));
}

export function getMonthFromDay(day: number): string {
  for (const m of MONTHS) {
    if (day >= m.start && day <= m.end) return m.name;
  }
  return 'january';
}

export function getRelativeDay(day: number): number {
  for (const m of MONTHS) {
    if (day >= m.start && day <= m.end) return day - m.start + 1;
  }
  return day;
}

export function getDateFromDay(day: number): Date {
  const date = new Date(EPOCH);
  date.setDate(date.getDate() + day - 1);
  return date;
}

export function formatDate(day: number): string {
  const date = getDateFromDay(day);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** When the day index next goes up. */
function getNextDayStart(now: number): number {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  const index = getDayIndex(now);
  if (index === 365) return GEN1_LAUNCH;
  // Where launch falls before local midnight, that midnight is still day 1 of Gen 1.
  if (getDayIndex(next.getTime()) === index) next.setDate(next.getDate() + 1);
  return next.getTime();
}

export function getTimeUntilNextDay(now = Date.now()): { hours: number; minutes: number; seconds: number } {
  const diff = getNextDayStart(now) - now;

  return {
    hours: Math.floor(diff / (1000 * 60 * 60)),
    minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
    seconds: Math.floor((diff % (1000 * 60)) / 1000),
  };
}

export function getDayFromDate(dateInput: Date | string): number {
  const d = typeof dateInput === 'string' 
    ? new Date(dateInput.includes('T') ? dateInput : dateInput + 'T00:00:00') 
    : dateInput;
  const diff = d.getTime() - EPOCH.getTime();
  const day = Math.floor(diff / (1000 * 60 * 60 * 24)) + 1;
  return Math.max(1, Math.min(365, day));
}

export function getMonthNumFromDay(day: number): number {
  if (day >= 335) return 12;
  if (day >= 305) return 11;
  if (day >= 274) return 10;
  if (day >= 244) return 9;
  if (day >= 213) return 8;
  if (day >= 182) return 7;
  if (day >= 152) return 6;
  if (day >= 121) return 5;
  if (day >= 91)  return 4;
  if (day >= 60)  return 3;
  if (day >= 32)  return 2;
  return 1;
}

