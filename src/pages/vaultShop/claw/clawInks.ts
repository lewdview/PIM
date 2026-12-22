/** Flat blacklight inks for the bonus claw. The poster reprints as a pull plays out: swing, grip, carry. */
export interface ClawInks {
  /** The two ring inks. Kept close in brightness so the pattern hums without strobing. */
  a: string;
  b: string;
  /** Claw petals, and the claw's inner petal and calyx. */
  petal: string;
  heart: string;
}

export const INK = '#160733';

export const PULL_INKS: ClawInks[] = [
  { a: '#5722c4', b: '#b8137c', petal: '#ff8a1f', heart: '#ffd91f' },
  { a: '#c0136f', b: '#e2491a', petal: '#b9e52f', heart: '#22c7b8' },
  { a: '#d92b1c', b: '#1a5fc4', petal: '#ffd91f', heart: '#ff6fb5' },
];
export const WIN_INKS: ClawInks = { a: '#ffc914', b: '#ff861f', petal: '#ff2e93', heart: '#ffd91f' };
export const JAM_INKS: ClawInks = { a: '#33215f', b: '#46307c', petal: '#9c86d6', heart: '#7561b0' };

export const inkVars = (k: ClawInks) => ({
  '--ring-a': k.a, '--ring-b': k.b, '--petal': k.petal, '--heart': k.heart,
}) as React.CSSProperties;
