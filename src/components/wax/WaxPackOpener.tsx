/**
 * WaxPackOpener.tsx: opens Gen 1 wax packs, one after another for a hobby box, or a single Gen 1 card won any other way. The unwrap, the shake and the
 * foil stick are in waxEngine.ts; the cards on screen are the real Gen 1 fronts.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { OwnedCard } from '../../services/vaultService';
import { FOIL_PRIZES, hasFoil, type FoilPrize } from '../../lib/waxFoils';
import { useChromeHold } from '../../hooks/useChromeHold';
import { useGlobalPlayer } from '../../store/useGlobalPlayer';
import Gen1CardFront from '../Gen1CardFront';
import { runWaxPack } from './waxEngine';
import './wax.css';

const ORDER = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];

interface Props {
  /** Each pack's cards. */
  packs: OwnedCard[][];
  /** Prizes by copy id, from openWaxFoils(). */
  prizes: Record<string, FoilPrize>;
  onDone: () => void;
}

export default function WaxPackOpener({ packs, prizes, onDone }: Props) {
  const [n, setN] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  // Read when a pack starts. A slow reply mustn't restart the pack on screen: its canvas can't be used twice.
  const paid = useRef(prizes);
  paid.current = prizes;
  useChromeHold(true);
  useEffect(() => { useGlobalPlayer.getState().stop(); }, []);

  // The best card goes last. It shakes when it's Rare or better.
  const cards = useMemo(() => [...packs[n]].sort((a, b) => ORDER.indexOf(a.card.rarity) - ORDER.indexOf(b.card.rarity)), [packs, n]);
  const more = n < packs.length - 1;
  const dedicated = cards.length === 1 && cards[0].source === 'dedicated';

  useEffect(() => {
    if (!root.current) return;
    // The pack is drawn with WebGL. If that gives out, the cards are already theirs, so go straight to them.
    try {
      return runWaxPack(root.current, {
        cards: cards.map((c, i) => ({ id: c.id, name: c.card.title, day: c.card.day, audioUrl: c.card.audioUrl, hit: i === cards.length - 1 && ORDER.indexOf(c.card.rarity) >= 2 })),
        foils: cards.filter((c) => hasFoil(c) && paid.current[c.id]).map((c) => FOIL_PRIZES[paid.current[c.id]]),
        // The shop's wrapper promises five cards and a foil stick behind every Legendary.
        wrapper: dedicated ? 'dedicated' : cards.length === 5 && cards.every((c) => c.source === 'pack_wax') ? 'pack' : 'single',
        doneLabel: more ? 'Next pack' : dedicated ? 'See who it’s for' : cards.length === 1 ? 'See your card' : 'See your cards',
        onDone: () => (more ? setN(n + 1) : done.current()),
        onFail: () => done.current(),
      });
    } catch (e) {
      console.error('Wax pack failed:', e);
      done.current();
    }
  }, [cards, more, n, dedicated]);

  return (
    <div className="wx" ref={root} key={n}>
      <svg data-w="rings" preserveAspectRatio="xMidYMid slice" viewBox="-500 -500 1000 1000" aria-hidden="true" />
      <div data-w="rays" aria-hidden="true" />
      <div data-w="stage" />
      <div data-w="fan">
        {cards.map((c, i) => (
          <figure key={c.id} className={i === cards.length - 1 && ORDER.indexOf(c.card.rarity) >= 2 ? 'hit' : undefined}>
            <div className="in">
              <img className="bk" src="/data/logos/gen1_back_bombshell.jpg" alt="" />
              <div><Gen1CardFront card={c.card} coverUrl={c.card.coverUrl} edition={c.edition} showOnly /></div>
              <div className="shine" />
            </div>
          </figure>
        ))}
      </div>
      <canvas data-w="c" role="img" aria-label="A stick of silver foil. Rub it to find the prize underneath." />
      <header>
        <h1>{dedicated ? 'Dedicated card' : cards.length === 1 ? 'Gen 1 card' : 'Gen 1 wax pack'}{packs.length > 1 && <small>Pack {n + 1} of {packs.length}</small>}</h1>
        <button type="button" data-w="snd" aria-pressed="true">Sound on</button>
      </header>
      <footer>
        <p data-w="hint" aria-live="polite">Loading the pack</p>
        <button type="button" data-w="go">Open the pack</button>
        {more && <button type="button" data-w="skip" onClick={() => done.current()}>Show every card now</button>}
        <div data-w="won" aria-label="Prizes won" />
      </footer>
    </div>
  );
}
