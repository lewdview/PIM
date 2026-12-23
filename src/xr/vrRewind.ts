// ═══════════════════════════════════════════════════════════════
//  PIM VR — Signal Lost: three strikes, healing, rewinds
//  The flat game's miss system, for VR. Every miss is a strike (misses
//  closer together than 0.35 s count once). Holding notes fills the heal
//  gauge (28% a second while any hold is kept, slowly draining otherwise);
//  a full gauge takes back a strike. A third strike rewinds the song 2.5 s:
//  the world runs backwards, notes missed in that stretch come back, and the
//  first second after it can't add strikes. Three rewinds a run; a third
//  strike after that ends the run: SIGNAL LOST.
// ═══════════════════════════════════════════════════════════════

export const STRIKES = 3;
export const REWINDS = 3;
export const REWIND_BACK = 2.5; // seconds of song it goes back
export const REWIND_ANIM = 1.2; // seconds the world takes to run backwards
const GRACE = 1.0; // song seconds after the rewind point with no strikes
const MISS_GAP = 0.35;
const HEAL_FILL = 0.28;
const HEAL_DRAIN = 0.015;

export type SignalEvent = 'strike' | 'healed' | 'rewind' | 'lost' | null;

export class Signal {
  strikes = 0;
  heal = 0;
  rewindsUsed = 0;
  /** Set while the world runs backwards. */
  rewinding: { from: number; to: number; at: number } | null = null;
  private lastMissAt = -Infinity;
  private graceUntil = -Infinity;

  get rewindsLeft(): number {
    return REWINDS - this.rewindsUsed;
  }

  /** A miss at song time `t` (wall-clock `wall` seconds, for the 0.35 s rule). */
  miss(t: number, wall: number): SignalEvent {
    if (this.rewinding || t < this.graceUntil) return null;
    if (wall - this.lastMissAt < MISS_GAP) return null;
    this.lastMissAt = wall;
    this.strikes++;
    if (this.strikes < STRIKES) return 'strike';
    if (this.rewindsUsed >= REWINDS) return 'lost';
    this.rewindsUsed++;
    this.rewinding = { from: t, to: Math.max(0, t - REWIND_BACK), at: wall };
    return 'rewind';
  }

  /** Holding fills the gauge; full takes back a strike. */
  tick(dt: number, holding: boolean): SignalEvent {
    if (this.rewinding) return null;
    if (!holding) {
      this.heal = Math.max(0, this.heal - dt * HEAL_DRAIN);
      return null;
    }
    this.heal = Math.min(1, this.heal + dt * HEAL_FILL);
    if (this.heal >= 1 && this.strikes > 0) {
      this.strikes--;
      this.heal = 0;
      return 'healed';
    }
    return null;
  }

  /** Song time to show while rewinding, or null once it's done (then `finish` it). */
  rewindTime(wall: number): number | null {
    const r = this.rewinding;
    if (!r) return null;
    const k = (wall - r.at) / REWIND_ANIM;
    if (k >= 1) return null;
    const e = k * k * (3 - 2 * k);
    return r.from + (r.to - r.from) * e;
  }

  finishRewind(): number {
    const to = this.rewinding?.to ?? 0;
    this.rewinding = null;
    this.strikes = 0;
    this.graceUntil = to + GRACE;
    return to;
  }

  reset() {
    this.strikes = 0;
    this.heal = 0;
    this.rewindsUsed = 0;
    this.rewinding = null;
    this.lastMissAt = -Infinity;
    this.graceUntil = -Infinity;
  }
}
