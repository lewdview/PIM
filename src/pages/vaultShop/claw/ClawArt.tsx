import { CLAW_LETTERING, type ClawPhrase } from './clawLettering';
import '../../../styles/clawMachine.css';

/** A phrase in the poster lettering. Decorative unless `label` is given. */
export function PosterText({ phrase, label, className }: { phrase: ClawPhrase; label?: string; className?: string }) {
  const { box, lines } = CLAW_LETTERING[phrase];
  const [, , w, h] = box.split(' ').map(Number);
  return (
    <svg
      viewBox={`-5 -5 ${w + 10} ${h + 10}`} className={`poster-text${className ? ` ${className}` : ''}`}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {lines.map((d, i) => <path key={i} d={d} className={`poster-line-${i}`} />)}
    </svg>
  );
}

/** The claw: a lily hanging upside down on its vine. The outer petals close around a pack. */
export function LilyClaw({ open, width = 120 }: { open: boolean; width?: number }) {
  const side = (mirror: boolean) => (
    <g transform={mirror ? 'translate(120 0) scale(-1 1)' : undefined}>
      <g className="lily-petal" style={{ transform: `rotate(${open ? 27 : 1}deg)` }}>
        <path className="lily-fill" d="M57 20C41 22 19 41 15 64C12 86 30 99 51 109C55 111 57 107 54 104C45 93 42 82 45 69C48 54 57 45 61 34Z" />
        <path className="lily-vein" d="M50 30C36 41 26 55 26 69C26 83 36 94 47 102M53 34C42 46 35 58 35 71C35 81 39 89 44 95M44 31C33 39 24 49 20 60" />
      </g>
    </g>
  );
  return (
    <svg viewBox="0 0 120 110" width={width} height={width * 110 / 120} className="lily" aria-hidden>
      <path className="lily-heart" d="M60 22C47 40 45 62 60 90C75 62 73 40 60 22Z" />
      <path className="lily-vein" d="M60 34V78M54 42C52 54 54 65 58 74M66 42C68 54 66 65 62 74" />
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

/** One of the three tries: a closed bud, the open lily in play, or a spent, drooping one. */
export function TryBud({ state }: { state: 'waiting' | 'now' | 'spent' }) {
  return (
    <svg viewBox="0 0 40 52" className={`bud bud-${state}`} aria-hidden>
      {state === 'spent' ? (
        <path className="bud-stem" d="M20 50C20 34 18 18 26 14C34 11 35 20 33 27" />
      ) : <path className="bud-stem" d="M20 50C20 42 17 38 20 28M20 44C26 43 30 39 31 34" />}
      {state === 'now' && <>
        <path className="bud-petal" d="M20 32C8 32 2 20 3 6C12 9 19 17 20 32ZM20 32C32 32 38 20 37 6C28 9 21 17 20 32Z" />
        <path className="bud-heart" d="M20 34C12 24 13 12 20 2C27 12 28 24 20 34Z" />
      </>}
      {state === 'waiting' && <path className="bud-petal" d="M20 34C10 27 12 14 20 6C28 14 30 27 20 34ZM20 34C17 25 17 17 20 10" />}
      {state === 'spent' && <path className="bud-petal" d="M33 25C26 30 27 38 32 45C38 40 40 31 33 25Z" />}
    </svg>
  );
}

/** Second ink for each sleeve ink. */
const PARTNER: Record<string, string> = {
  '#ff2e93': '#ffd91f', '#ff6a1a': '#5722c4', '#ffd91f': '#ff2e93', '#22c7b8': '#5722c4',
  '#8a4bff': '#ff8a1f', '#f23a2a': '#22c7b8', '#b9e52f': '#c0136f', '#3d86ff': '#ffd91f',
};

/** The three cover drawings for a sealed sleeve: keyhole, record, peacock feather. */
export function SleeveArt({ accent }: { accent: string }) {
  const keys = Object.keys(PARTNER);
  const motif = Math.max(0, keys.indexOf(accent)) % 3;
  const two = PARTNER[accent] ?? '#ffd91f';
  return (
    <svg viewBox="0 0 100 136" preserveAspectRatio="none" className="sleeve-art" aria-hidden>
      <rect width="100" height="136" fill={accent} />
      <g stroke={INKED} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" fill="none">
        {motif === 0 && <>
          <path fill={two} d="M0 136V74C0 34 20 10 50 10S100 34 100 74V136Z" />
          <path fill={accent} d="M15 136V78C15 46 29 27 50 27S85 46 85 78V136Z" />
          <path fill={two} d="M29 136V82C29 59 37 44 50 44S71 59 71 82V136Z" />
          <path fill={INKED} d="M50 62A11 11 0 0 1 57 81L62 112H38L43 81A11 11 0 0 1 50 62Z" />
        </>}
        {motif === 1 && <>
          <path fill={two} d="M0 96C18 74 30 108 50 92S84 70 100 88V136H0Z" />
          <path d="M0 110C18 88 30 122 50 106S84 84 100 102M0 124C18 102 30 136 50 120S84 98 100 116" />
          <circle cx="50" cy="52" r="38" fill={INKED} />
          <circle cx="50" cy="52" r="29" stroke={accent} strokeWidth="1.6" />
          <circle cx="50" cy="52" r="22" stroke={accent} strokeWidth="1.6" />
          <circle cx="50" cy="52" r="14" fill={two} />
          <circle cx="50" cy="52" r="3" fill={INKED} />
        </>}
        {motif === 2 && <>
          <path d="M50 136C50 112 50 104 50 92M50 128C34 126 18 116 8 96M50 128C66 126 82 116 92 96M50 116C34 112 20 100 6 78M50 116C66 112 80 100 94 78" />
          <path fill={two} d="M50 8C80 30 88 58 78 78C70 94 58 98 50 98S30 94 22 78C12 58 20 30 50 8Z" />
          <path fill={accent} d="M50 30C68 44 72 60 66 72C61 82 55 84 50 84S39 82 34 72C28 60 32 44 50 30Z" />
          <path fill={INKED} d="M50 46C60 54 62 62 59 68C56 74 53 75 50 75S44 74 41 68C38 62 40 54 50 46Z" />
        </>}
      </g>
    </svg>
  );
}
const INKED = '#160733';
