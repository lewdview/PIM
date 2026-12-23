import { CLAW_LETTERING, type ClawPhrase } from './clawLettering';
import '../../../styles/clawMachine.css';

/**
 * A phrase in the poster lettering. Decorative unless `label` is given. With `dance` the letters
 * rise in one at a time, then ride a slow wave. Outlines sit in their own layer under every fill.
 */
export function PosterText({ phrase, label, dance }: { phrase: ClawPhrase; label?: string; dance?: boolean }) {
  const { box, lines } = CLAW_LETTERING[phrase];
  const [, , w, h] = box.split(' ').map(Number);
  const letters = lines.flat();
  return (
    <svg
      viewBox={`-5 -5 ${w + 10} ${h + 10}`} className={`poster-text${dance ? ' is-dancing' : ''}`}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {['poster-ink', 'poster-fill'].map(layer => (
        <g key={layer} className={layer}>
          {letters.map((d, i) => <path key={i} d={d} style={{ ['--i' as string]: i }} />)}
        </g>
      ))}
    </svg>
  );
}

/** The claw: a lily hanging upside down on its vine. The outer petals close around a pack. */
export function LilyClaw({ open, width = 120 }: { open: boolean; width?: number }) {
  const side = (mirror: boolean) => (
    <g transform={mirror ? 'translate(120 0) scale(-1 1)' : undefined}>
      <g className="lily-petal" style={{ transform: `rotate(calc(${open ? 27 : 1}deg + var(--lag, 0) * ${open ? (mirror ? -0.32 : 0.32) : 0}deg))` }}>
        <g className={open ? 'lily-breathe' : undefined}>
        <path className="lily-fill" d="M57 20C41 22 19 41 15 64C12 86 30 99 51 109C55 111 57 107 54 104C45 93 42 82 45 69C48 54 57 45 61 34Z" />
        <path className="lily-vein" d="M50 30C36 41 26 55 26 69C26 83 36 94 47 102M53 34C42 46 35 58 35 71C35 81 39 89 44 95M44 31C33 39 24 49 20 60" />
        </g>
      </g>
    </g>
  );
  return (
    <svg viewBox="0 0 120 110" width={width} height={width * 110 / 120} className="lily" aria-hidden>
      <g className="lily-tongue">
        <path className="lily-heart" d="M60 22C47 40 45 62 60 90C75 62 73 40 60 22Z" />
        <path className="lily-vein" d="M60 34V78M54 42C52 54 54 65 58 74M66 42C68 54 66 65 62 74" />
      </g>
      {side(false)}
      {side(true)}
      <path className="lily-heart" d="M60 -2C54 6 42 7 33 19C31 23 34 26 38 24C46 21 48 27 50 33C52 27 57 27 60 37C63 27 68 27 70 33C72 27 74 21 82 24C86 26 89 23 87 19C78 7 66 6 60 -2Z" />
      <path className="lily-vein" d="M60 6V26M55 10C50 14 45 16 41 19M65 10C70 14 75 16 79 19" />
    </svg>
  );
}

/** The prize chute: a gramophone's morning-glory horn. Drawn in two halves so a pack can fall between them. */
export function HornBack() {
  return (
    <svg viewBox="0 0 200 230" className="horn" aria-hidden>
      <path className="horn-lip" d="M4 58C2 36 22 34 34 24C48 10 64 20 78 12C92 2 108 2 122 12C136 20 152 10 166 24C178 34 198 36 196 58C190 84 150 98 100 98C50 98 10 84 4 58Z" />
      <path className="horn-throat" d="M24 58C28 38 60 30 100 30C140 30 172 38 176 58C170 78 138 88 100 88C62 88 30 78 24 58Z" />
      <path className="horn-ray" d="M100 74L52 36M100 74L76 31M100 74V30M100 74L124 31M100 74L148 36M100 74L30 48M100 74L170 48" />
    </svg>
  );
}
export function HornFront() {
  return (
    <svg viewBox="0 0 200 230" className="horn" aria-hidden>
      <path className="horn-bell" d="M4 58C10 84 50 88 62 84C74 92 90 92 100 86C110 92 126 92 138 84C150 88 190 84 196 58C194 104 142 122 128 168C124 184 126 208 138 232H62C74 208 76 184 72 168C58 122 6 104 4 58Z" />
      <path className="horn-vein" d="M62 84C68 116 86 140 88 176C89 198 86 216 82 232M100 86V232M138 84C132 116 114 140 112 176C111 198 114 216 118 232M28 80C44 108 74 128 80 168M172 80C156 108 126 128 120 168" />
    </svg>
  );
}

/** Second ink for each sleeve ink. */
const PARTNER: Record<string, string> = {
  '#ff2e93': '#ffd91f', '#ff6a1a': '#5722c4', '#ffd91f': '#ff2e93', '#22c7b8': '#5722c4',
  '#8a4bff': '#ff8a1f', '#f23a2a': '#22c7b8', '#b9e52f': '#c0136f', '#3d86ff': '#ffd91f',
};

/**
 * The three cover drawings for a sealed sleeve: keyhole, record, peacock feather.
 * Live ones move: something blinks in the keyhole, the record spins, the feather's eye looks
 * around (see useWatchers). `seed` staggers them.
 */
export function SleeveArt({ accent, seed = 0, live = true }: { accent: string; seed?: number; live?: boolean }) {
  const keys = Object.keys(PARTNER);
  const motif = Math.max(0, keys.indexOf(accent)) % 3;
  const two = PARTNER[accent] ?? '#ffd91f';
  return (
    <svg viewBox="0 0 100 136" preserveAspectRatio="none" className={`sleeve-art${live ? ' is-live' : ''}`} style={{ ['--seed' as string]: seed }} aria-hidden>
      <rect width="100" height="136" fill={accent} />
      <g stroke={INKED} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" fill="none">
        {motif === 0 && <>
          <path fill={two} d="M0 136V74C0 34 20 10 50 10S100 34 100 74V136Z" />
          <path fill={accent} d="M15 136V78C15 46 29 27 50 27S85 46 85 78V136Z" />
          <path fill={two} d="M29 136V82C29 59 37 44 50 44S71 59 71 82V136Z" />
          <path fill={INKED} d="M50 62A11 11 0 0 1 57 81L62 112H38L43 81A11 11 0 0 1 50 62Z" />
          {live && <g className="sleeve-peek" fill="#fff" stroke="none"><ellipse cx="46.4" cy="74" rx="2.3" ry="3.4" /><ellipse cx="53.6" cy="74" rx="2.3" ry="3.4" /></g>}
        </>}
        {motif === 1 && <>
          <path fill={two} d="M0 96C18 74 30 108 50 92S84 70 100 88V136H0Z" />
          <path d="M0 110C18 88 30 122 50 106S84 84 100 102M0 124C18 102 30 136 50 120S84 98 100 116" />
          <circle cx="50" cy="52" r="38" fill={INKED} />
          <circle cx="50" cy="52" r="29" stroke={accent} strokeWidth="1.6" />
          <circle cx="50" cy="52" r="22" stroke={accent} strokeWidth="1.6" />
          <g className="sleeve-disc">
            <path stroke={two} strokeWidth="3.4" d="M50 19A33 33 0 0 1 75 31M50 85A33 33 0 0 1 25 73M50 27A25 25 0 0 1 66 33M50 77A25 25 0 0 1 34 71" />
            <circle cx="50" cy="52" r="14" fill={two} />
            <path strokeWidth="2.4" d="M50 43A9 9 0 0 1 59 52" />
          </g>
          <circle cx="50" cy="52" r="3" fill={INKED} />
        </>}
        {motif === 2 && <>
          <path d="M50 136C50 112 50 104 50 92M50 128C34 126 18 116 8 96M50 128C66 126 82 116 92 96M50 116C34 112 20 100 6 78M50 116C66 112 80 100 94 78" />
          <path fill={two} d="M50 8C80 30 88 58 78 78C70 94 58 98 50 98S30 94 22 78C12 58 20 30 50 8Z" />
          <path fill={accent} d="M50 30C68 44 72 60 66 72C61 82 55 84 50 84S39 82 34 72C28 60 32 44 50 30Z" />
          <g className={live ? 'sleeve-pupil' : undefined}>
            <path fill={INKED} d="M50 48C58 55 60 62 57 67C55 72 52 73 50 73S45 72 43 67C40 62 42 55 50 48Z" />
            <circle cx="53" cy="60" r="2.6" fill="#fff" stroke="none" />
          </g>
        </>}
      </g>
    </svg>
  );
}
const INKED = '#160733';
