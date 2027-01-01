/**
 * DedicatedOpening.tsx: opening a Dedicated card. It comes in its own gold wrapper, and what follows isn't a list of
 * cards: it's the card playing its moment, who the song is for, and the dedication. Shown over the page that earned
 * it, so a results screen with other prizes on it stays where it was.
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { OwnedCard, VaultCard } from '../../services/vaultService';
import { MYTHICS, mythicStill } from '../../lib/gen1Mythics';
import Gen1CardFront from '../Gen1CardFront';
import MythicViewer from '../MythicViewer';
import PimLoader from '../PimLoader';
import Quiet from '../Quiet';
import './dedicatedOpening.css';

const WaxPackOpener = lazy(() => import('./WaxPackOpener'));
const place = (k: number) => `${k}${k % 100 > 10 && k % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][k % 10] ?? 'th'}`;

export default function DedicatedOpening({ cardId, number, onClose }: { cardId: string; number: number; onClose: () => void }) {
  const [step, setStep] = useState<'pack' | 'card'>('pack');
  const [reading, setReading] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const m = MYTHICS[cardId];
  const owned = useMemo<OwnedCard>(() => {
    const day = Number(cardId.replace(/\D/g, ''));
    const card: VaultCard = {
      id: cardId, day, title: m.title, storageTitle: m.page, mood: 'dark', rarity: 'mythic', energy: 0.5, valence: 0.5, tempo: 0, genre: [], tags: ['gen-1'],
      coverUrl: mythicStill(cardId, 1000 + number)!, audioUrl: `/mythics/${m.page}.mp3`, description: '', claimedCount: 0, maxSupply: 0, cardSet: 'gen-1',
    };
    return { id: `${cardId}-dedicated`, cardId, card, source: 'dedicated', claimedAt: '', edition: 1000 + number, cardSet: 'gen-1' };
  }, [cardId, m, number]);
  useEffect(() => { if (step === 'card') box.current?.focus(); }, [step]);

  const toCard = () => setStep('card');
  return createPortal(
    // Clicks and keys bubble through React to the page underneath, so they stop here.
    <div onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {step === 'pack' ? (
        <Quiet name="DEDICATED_PACK" fallback={<div className="dd"><button type="button" onClick={toCard}>See your card</button></div>}>
          <Suspense fallback={<PimLoader size="page" label="Getting your card" />}>
            <WaxPackOpener packs={[[owned]]} prizes={{}} onDone={toCard} />
          </Suspense>
        </Quiet>
      ) : (
        <div className="dd" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`${m.title}, Dedicated card`}>
          <div className="dd-card g1-pop" data-awake><div><Gen1CardFront card={owned.card} coverUrl={owned.card.coverUrl} edition={owned.edition} clean live={() => setReading(true)} /></div></div>
          <div className="dd-say">
            <h1>For {m.dedicated?.to}</h1>
            <p>You’re the {place(number)} person to full combo {m.title}. This card can’t be bought.</p>
            <button type="button" onClick={() => setReading(true)}>Read the dedication</button>
            <button type="button" className="is-line" onClick={onClose}>Back to your results</button>
          </div>
        </div>
      )}
      {reading && <MythicViewer cardId={cardId} edition={owned.edition} back onClose={() => setReading(false)} />}
    </div>, document.body);
}
