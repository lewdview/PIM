/**
 * Gen1CardFront.tsx: the front of a Gen 1 card, laid out like a trading card.
 *
 *   common     the wide scene, in a window
 *   uncommon   the poster, in a taller window
 *   rare       the poster edge to edge, with a foil shine
 *   legendary  one of ten pieces of the wide scene, picked by the copy number
 *   mythic     its own design; the copy number picks the finish, and it opens to play with
 *
 * The rules text says what the card does in PIM. Keep it in step with DURATION_LIMITS in AudioPreview.
 */
import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { VaultCard } from '../services/vaultService';
import { gen1Number, gen1Run, isBoxTopper, legendaryPiece, weeklySongOf } from '../lib/gen1';
import { mythicCopy, mythicStill } from '../lib/gen1Mythics';
import MythicViewer from './MythicViewer';
import './Gen1CardFront.css';

const SYMBOL = { common: '#fff6dd', uncommon: '#00c8e8', rare: '#39e614', legendary: '#ffb800', mythic: '#a855f7' };
const PLAYS = { common: 'hear the first 15 seconds of this song.', uncommon: 'hear the first minute of this song.', rare: 'hear this whole song.', legendary: 'hear this whole song.', mythic: 'hear this whole song.' };

const Tape = ({ rarity }: { rarity: VaultCard['rarity'] }) => (
  <svg viewBox="0 0 32 22" role="img" aria-label={rarity}>
    <rect x="1" y="1" width="30" height="20" rx="3" fill={SYMBOL[rarity]} stroke="#14041f" strokeWidth="2" />
    <rect x="6" y="6" width="20" height="8" rx="4" fill="#14041f" />
    <circle cx="10.5" cy="10" r="2.4" fill={SYMBOL[rarity]} /><circle cx="21.5" cy="10" r="2.4" fill={SYMBOL[rarity]} />
  </svg>
);

const Mood = ({ mood }: { mood: 'light' | 'dark' }) => (
  <svg viewBox="0 0 24 24" role="img" aria-label={`${mood} song`}>
    <circle cx="12" cy="12" r="11" fill={mood === 'dark' ? '#1b0638' : '#ff7a00'} />
    {mood === 'dark' ? <path d="M15.5 4.8A8 8 0 1 0 19.4 15 6.6 6.6 0 0 1 15.5 4.8Z" fill="#ffe14a" /> : <circle cx="12" cy="12" r="6" fill="#ffe14a" />}
  </svg>
);

/** One of ten pieces: 5 across, 2 down. A square picture gives up its top and bottom to fit. */
function pieceStyle(src: string, piece: number): CSSProperties {
  const square = !/legendary|\/lb\//.test(src);
  // Each piece fills 92 of the card's 100 units and 125 of its 140.
  const w = 460, h = square ? 460 : 258, top = square ? (460 - 258) / 2 : 0;
  const col = (piece - 1) % 5, row = piece > 5 ? 1 : 0;
  return { backgroundImage: `url("${src}")`, backgroundSize: `${w}cqw ${h}cqw`, backgroundPosition: `${-col * 92}cqw ${-(top + row * 129)}cqw` };
}

interface Props { card: VaultCard; coverUrl: string; edition?: number; fullSong?: boolean; children?: ReactNode; onPlay?: () => void; onInfo?: () => void; /** Only show it: no buttons, as while a pack is being opened. */ showOnly?: boolean }

export default function Gen1CardFront({ card, coverUrl, edition, fullSong, children, onPlay, onInfo, showOnly }: Props) {
  const [held, setHeld] = useState(false);
  const rarity = card.rarity;
  const n = gen1Number(card.day);
  const song = weeklySongOf(card.day)?.song;
  const topper = isBoxTopper(card.day);
  const run = gen1Run(card.day, rarity);
  const digits = String(run).length;
  const copy = `${topper ? 'BOX TOPPER' : rarity[0].toUpperCase()} ${edition ? String(edition).padStart(digits, '0') : '?'.repeat(digits)}/${run}`;
  const press = (fn: () => void) => (e: MouseEvent) => { e.stopPropagation(); fn(); };
  const acts = (onPlay || onInfo) && (
    <div className="acts">
      {onPlay && <button type="button" onClick={press(onPlay)}>Play PIM</button>}
      {onInfo && <button type="button" onClick={press(onInfo)}>Info</button>}
    </div>
  );
  const foot = (
    <div className="foot"><span>{copy}<br />{n ? `GEN 1 · WK ${n.week} · DAY ${n.day}${n.side.toUpperCase()}` : 'GEN 1'}</span><span>{rarity === 'legendary' && !topper ? card.title : 'th3scr1b3.art'}</span></div>
  );
  const corner = song?.seconds ? `${Math.floor(song.seconds / 60)}:${String(song.seconds % 60).padStart(2, '0')}` : card.tempo ? `${Math.round(card.tempo)} BPM` : '';

  const still = rarity === 'mythic' ? mythicStill(card.id, edition) : null;
  if (still) {
    const copyOf = mythicCopy(edition);
    return (
      <div className="g1 mythic">
        <img className="still" src={still} alt={`${card.title} Mythic${copyOf ? `, ${copyOf.name} ${copyOf.text}` : ''}`} />
        {!showOnly && (
          <div className="mx">
            {children}
            <div className="acts">
              <button type="button" className="up" onClick={press(() => setHeld(true))}>Pick it up</button>
              {onPlay && <button type="button" onClick={press(onPlay)}>Play PIM</button>}
              {onInfo && <button type="button" onClick={press(onInfo)}>Info</button>}
            </div>
          </div>
        )}
        <span className="no">{copyOf ? `${copyOf.name} ${copyOf.text}` : 'Mythic'}</span>
        {held && <MythicViewer cardId={card.id} edition={edition} onClose={() => setHeld(false)} />}
      </div>
    );
  }

  if (rarity === 'legendary' && !topper) {
    const piece = legendaryPiece(edition);
    return (
      <div className="g1 legendary"><div className="card">
        <div className="frame" style={pieceStyle(coverUrl, piece)} role="img" aria-label={`${card.title}, piece ${piece} of 10`}>
          <div className="bar"><b>{edition ? `${piece} of 10` : 'One of 10'}</b><Tape rarity={rarity} /></div>
          <div className="extra">{children}{acts}</div>
        </div>
        {foot}
      </div></div>
    );
  }

  const edge = topper || rarity === 'rare' || rarity === 'mythic';
  const line = topper ? 'Early. Only ten exist.' : song?.lines?.[rarity];
  const size: CSSProperties = edge ? {} : { height: `${rarity === 'uncommon' ? 66 : 50}cqw` };
  return (
    <div className={`g1${edge ? ' rare' : ''}${topper ? ' topper' : ''}${acts ? ' has-acts' : ''}`}><div className="card">
      <div className="frame">
        {!edge && <div className="bar"><b>{card.title}</b><Mood mood={card.mood} /></div>}
        <div className="art" style={{ ...size, backgroundImage: `url("${coverUrl}")`, ...(rarity === 'uncommon' ? { backgroundPosition: '50% 12%' } : {}) }} role="img" aria-label={`${card.title} cover`} />
        <div className="extra over">{children}</div>
        <div className="bar type"><b>{edge ? card.title : 'Song, by TH3SCR1B3'}</b><Tape rarity={rarity} /></div>
        <div className="text">
          <b>Play:</b> {fullSong ? PLAYS.rare : PLAYS[rarity]}
          {line && <em>{line}</em>}
        </div>
        {acts}
        {corner && <span className="corner">{corner}</span>}
      </div>
      {foot}
    </div></div>
  );
}
