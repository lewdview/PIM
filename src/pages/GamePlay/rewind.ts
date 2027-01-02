// ═══════════════════════════════════════════════════════════════
//  The continue rewind: how far back the song goes, and how long it takes.
//  Times here are note times (song position less the player's audio offset).
// ═══════════════════════════════════════════════════════════════

/** Seconds of song a continue goes back, at least. */
export const REWIND_BACK = 2.5;
/** Seconds the highway takes to run backwards. */
export const REWIND_ANIM = 1.2;
/** Missed notes up to this long before the rewind point come back too. */
export const REWIND_REACH = 0.5;
/** Song that plays before the first note that comes back, so there's time to find the beat. */
export const RUN_UP = 1;

/** Does this missed note come back when the run failed at `failT`? */
export function comesBack(noteTime: number, failT: number): boolean {
  return noteTime >= failT - REWIND_BACK - REWIND_REACH && noteTime <= failT + REWIND_REACH;
}

/** Where the song picks up: 2.5 s back, or further if the first returning note would land with no run-up. */
export function resumePoint(failT: number, missedTimes: Iterable<number>): number {
  let at = failT - REWIND_BACK;
  for (const time of missedTimes) if (comesBack(time, failT)) at = Math.min(at, time - RUN_UP);
  return at;
}
