/**
 * Gen0Packs.tsx: every Gen 0 pack with its price and how many are left, and the cards still unclaimed.
 */
import { cardsLeft, gen0Stock, packsLeft, type Minted } from '../../lib/packStock';
import type { PitPack, VendSlot } from './clawPits';
import './packStore.css';

const TIERS = ['common', 'uncommon', 'rare', 'legendary', 'mythic'] as const;

interface Props { rows: VendSlot[][]; minted: Minted | null; failed: boolean; lockedIds: Set<string>; busy: boolean; onBuy: (pack: PitPack) => void }

export default function Gen0Packs({ rows, minted, failed, lockedIds, busy, onBuy }: Props) {
  const stock = minted && gen0Stock(minted);
  // Bombshells sit in the machine twice, for dollars and for sparks, so group by the pack itself.
  const groups = new Map<string, PitPack[]>();
  for (const { pack } of rows.flat()) {
    if (!pack || pack.category === 'free') continue;
    groups.set(pack.category, [...(groups.get(pack.category) ?? []), pack]);
  }

  return (
    <section className="ps ps-gen0" aria-labelledby="gen0-title">
      <h2 id="gen0-title">Gen 0 packs left</h2>
      {failed && !minted && <p role="alert">Couldn’t load how many are left. Reload to try again.</p>}
      {stock && (
        <>
          <p className="ps-total"><b>{cardsLeft(stock).toLocaleString()}</b> cards left</p>
          <ul className="ps-tiers">
            {TIERS.map((r) => <li key={r}><i data-rarity={r} /><span>{r[0].toUpperCase() + r.slice(1)}</span><b>{stock[r].left.toLocaleString()}</b></li>)}
          </ul>
        </>
      )}
      <ul className="ps-packs">
        {[...groups].map(([category, packs]) => (
          <li key={category}>
            <div><h3>{packs[0].label.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())}</h3><p>{packs[0].description}</p></div>
            <div className="ps-sizes">
              {packs.map((p) => {
                // A Prophecy pack holds a song that isn't out, so it has no stock among the ones that are.
                const left = minted && category !== 'prophecy' ? packsLeft(category, p.cardCount, minted) : null;
                return (
                  <button key={p.id} type="button" disabled={busy || lockedIds.has(p.id) || left === 0} onClick={() => onBuy(p)}>
                    <b>{p.cardCount} {p.cardCount === 1 ? 'card' : 'cards'}</b>
                    <span>{p.price}</span>
                    {left !== null && <small>{left.toLocaleString()} left</small>}
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
      <p className="ps-note">All Gen 0 packs open from the same cards, so each one sold brings every count down.</p>
    </section>
  );
}
