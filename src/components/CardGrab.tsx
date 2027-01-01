/**
 * CardGrab.tsx: today's card on the way into its song. The wrapper drops in and tears by itself, the card jumps out with
 * its silhouettes behind it, then it rushes past into the level. Tap to skip. Started by grabCard() in useCardGrab.
 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { audioManager } from '../game/audio';
import { copyLabel, gen1Run, isGen1Card } from '../lib/gen1';
import { getCardSupplyCap } from '../utils/rarity';
import { useCardGrab } from '../store/useCardGrab';
import Card from './Card';
import Gen1CardFront from './Gen1CardFront';
import './cardGrab.css';

const Rip = () => <div className="cg-rip" />;

export default function CardGrab() {
  const { card: owned, leaving, finish } = useCardGrab();
  useEffect(() => {
    if (!owned) return;
    const t = setTimeout(() => audioManager.playSfx('open_chest', 0.9), 480);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); finish(); } };
    window.addEventListener('keydown', key);
    return () => { clearTimeout(t); window.removeEventListener('keydown', key); };
  }, [owned, finish]);
  if (!owned) return null;
  const { card, edition } = owned;
  const gen1 = isGen1Card(owned);
  const run = gen1 ? gen1Run(card.day, card.rarity) : getCardSupplyCap(card);
  return createPortal(
    <div className="cg" data-leaving={leaving || undefined} data-rarity={card.rarity} onClick={finish} role="status" aria-label={`You got ${card.title}, ${card.rarity}`}>
      <div className="cg-rays" />
      <div className="cg-spot">
        <div className="cg-card">
          <i /><i />
          <div>{gen1 ? <Gen1CardFront card={card} coverUrl={card.coverUrl} edition={edition} showOnly /> : <Card card={card} edition={edition} interactive={false} />}</div>
        </div>
        <Rip /><Rip />
      </div>
      <p><b>Your card</b><span>{card.rarity[0].toUpperCase() + card.rarity.slice(1)}{edition ? ` ${copyLabel(owned.card, edition, run)}` : ''}</span></p>
    </div>, document.body);
}
