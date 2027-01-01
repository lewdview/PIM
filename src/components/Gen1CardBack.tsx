/**
 * Gen1CardBack.tsx: the back of a Gen 1 card somebody owns. Sealed cards, and cards nobody has pulled, keep the plain
 * printed back (gen1_back_bombshell.jpg), which is the same for every rarity so it can't give one away.
 *
 *   every card   its number, what it plays, and a Play button
 *   legendary    which of the ten pieces this is
 *   mythic       the finish and its number, and its stems
 *   dedicated    who it's for, with the picture; tapping it opens the written dedication
 *
 * The front of an owned card is art only, so what can be tapped is here: the preview, Play, Info and a Mythic's stems.
 */
import { useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import type { VaultCard } from '../services/vaultService';
import { gen1Number, gen1Run, isBoxTopper, legendaryPiece } from '../lib/gen1';
import { MYTHICS, mythicCopy, mythicStill } from '../lib/gen1Mythics';
import MythicViewer from './MythicViewer';
import './Gen1CardBack.css';

const place = (k: number) => `${k}${k % 100 > 10 && k % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][k % 10] ?? 'th'}`;

interface Props { card: VaultCard; coverUrl: string; edition: number; onPlay?: () => void; onInfo?: () => void; /** The song preview. */ children?: ReactNode }

export default function Gen1CardBack({ card, coverUrl, edition, onPlay, onInfo, children }: Props) {
  const [reading, setReading] = useState(false);
  const { rarity, title, day } = card;
  const n = gen1Number(day);
  const topper = isBoxTopper(day);
  const run = gen1Run(day, rarity);
  const copy = rarity === 'mythic' ? mythicCopy(edition) : null;
  const mythic = rarity === 'mythic' ? MYTHICS[card.id] : undefined;
  const still = copy && mythicStill(card.id, edition);
  const to = copy?.finish === 'dedicated' ? mythic?.dedicated?.to : undefined;
  const piece = rarity === 'legendary' && !topper ? legendaryPiece(edition) : 0;
  const number = copy ? copy.text : `${String(edition).padStart(String(run).length, '0')}/${run}`;
  const kind = topper ? 'Box Topper' : rarity[0].toUpperCase() + rarity.slice(1);
  const press = (fn: () => void) => (e: MouseEvent) => { e.stopPropagation(); fn(); };

  return (
    <div className="g1b" data-mythic={rarity === 'mythic' || undefined}>
      <div className="g1b-crest"><img src="/data/logos/card_back_logo.png" alt="PIM th3v4ult, Poetry in Motion" /></div>
      <div className="g1b-tab"><span>{n ? `Gen 1 / Day ${n.day}${n.side.toUpperCase()}` : 'Gen 1'}</span><span>{kind}</span></div>
      <div className="g1b-body">
        <h3>{title}</h3>
        <p className="g1b-no"><b>{number}</b>{copy && <span>{copy.name}</span>}</p>

        {to && still ? (
          <button type="button" className="g1b-ded" disabled={!onPlay} onClick={press(() => setReading(true))}>
            <img src={still} alt="" />
            <span><b>For {to}</b>The {place(copy!.number)} person to full combo it.{onPlay && <u>Read the dedication</u>}</span>
          </button>
        ) : piece ? (
          <div className="g1b-set">
            <div className="g1b-ten" aria-hidden>
              {Array.from({ length: 10 }, (_, i) => (
                <i key={i} data-mine={i + 1 === piece || undefined} style={{ backgroundImage: `url("${coverUrl}")`, backgroundPosition: `${(i % 5) * 25}% ${i > 4 ? 100 : 0}%` }} />
              ))}
            </div>
            <p><b>{piece} of 10</b>All ten pieces build the scene.</p>
          </div>
        ) : (
          <p className="g1b-what">This card plays {rarity === 'common' ? 'the first 15 seconds of the song.' : rarity === 'uncommon' ? 'the first minute of the song.' : 'the whole song.'}</p>
        )}

        <div className="g1b-play" onClick={(e) => e.stopPropagation()}>{children}</div>
        {onPlay && (
          <div className="g1b-acts">
            <button type="button" onClick={press(onPlay)}>Play</button>
            {onInfo && <button type="button" onClick={press(onInfo)}>Info</button>}
            {rarity === 'mythic' && <Link href="/claim#stems" onClick={(e) => e.stopPropagation()}>Stems</Link>}
          </div>
        )}
      </div>
      {reading && <MythicViewer cardId={card.id} edition={edition} back onClose={() => setReading(false)} />}
    </div>
  );
}
