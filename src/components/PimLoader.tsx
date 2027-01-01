/**
 * PimLoader.tsx: the one thing PIM shows while it waits. The crest keeps time while two cards, Light's red and Dark's
 * blue, jump out from behind it. index.html carries the same markup, so it's up before any script has loaded.
 *
 *   page   fills the screen          section   fills the space it's in          chip   the two cards alone, in a line of text
 */
import './pimLoader.css';

export default function PimLoader({ size = 'section', label }: { size?: 'page' | 'section' | 'chip'; label?: string }) {
  if (size === 'chip') return <span className="pl-mark is-chip" aria-hidden><i /><i /></span>;
  return (
    <div className={`pl is-${size}`} role="status">
      <span className="pl-mark" aria-hidden><i /><i /><img src="/data/logos/card_back_logo.png" alt="" width={168} height={108} /></span>
      <b>{label ?? 'Loading'}</b>
    </div>
  );
}
