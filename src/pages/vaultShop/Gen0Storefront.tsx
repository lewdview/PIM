/**
 * Gen0Storefront.tsx: the Gen 0 shop. Four packs in two shelves: one for landing the big cards,
 * one for filling out the set. Every pack shows its odds, and what's left comes from the real counters.
 */
import { useMemo, useState, type ReactNode } from 'react';
import FoilPackFace from '../../components/foil/FoilPackFace';
import { cardsLeft, gen0Stock, type Minted } from '../../lib/packStock';
import { gen0Item, type Gen0Item } from '../../lib/gen0Shop';
import { getPackCoverFallback } from '../../utils/cardVariants';
import type { Gen0Pack } from '../../utils/rarity';
import { packsForSale, withSparks, type PitPack } from './clawPits';
import './packStore.css';

const TIERS = ['common', 'uncommon', 'rare', 'legendary', 'mythic'] as const;
const title = (r: string) => r[0].toUpperCase() + r.slice(1);

interface Props {
  minted: Minted | null; failed: boolean; busy: boolean; freeTaken: boolean; tokens: number;
  /** Gen 0 days this player owns, or null while that's loading or they aren't signed in. */
  owned: Set<number> | null;
  /** Songs that are out. */
  out: number;
  onBuy: (pack: PitPack) => void;
}

function Odds({ rates, label }: { rates: number[]; label: string }) {
  return (
    <div className="g0-odds">
      <p>{label}</p>
      <ul>{TIERS.map((r, i) => rates[i] > 0 && <li key={r}><i data-rarity={r} />{title(r)} <b>{rates[i]}%</b></li>)}</ul>
    </div>
  );
}

interface PackProps extends Pick<Props, 'busy' | 'tokens' | 'onBuy'> { item: Gen0Item; cover?: string; children: ReactNode; soldOut?: string }

// Kept outside the page: declared inside, it would remount on every tick of the clock and swallow taps.
function Pack({ item, cover, children, soldOut, busy, tokens, onBuy }: PackProps) {
  return (
    <article className="g0-item" id={item.category} aria-labelledby={`${item.category}-h`}>
      <div className="g0-art">
        <FoilPackFace accent={item.pack.accent} label={item.name} coverUrl={cover ?? item.pack.coverImage} category={item.category}
          fullArt={item.category === 'bombshell'} cardCount={item.pack.cardCount} interactive hideStickers />
      </div>
      <div className="g0-info">
        <h3 id={`${item.category}-h`}>{item.name}</h3>
        {children}
        <div className="g0-buy">
          {soldOut ? <p className="g0-soldout">{soldOut}</p> : item.sizes.map((p) => (
            <button key={p.id} type="button" className="g0-cash" disabled={busy} onClick={() => onBuy(p)}>
              <b>{p.price}</b><span>{p.cardCount} cards</span>
            </button>
          ))}
          {!soldOut && item.sizes.filter((p) => p.sparks).map((p) => (
            <button key={`${p.id}-v`} type="button" className="g0-sparks" disabled={busy} data-short={tokens < p.sparks! || undefined} onClick={() => onBuy(withSparks(p))}>
              <b>{p.sparks} V⚡</b><span>{p.cardCount} cards</span>
            </button>
          ))}
        </div>
      </div>
    </article>
  );
}

export default function Gen0Storefront({ minted, failed, busy, freeTaken, tokens, owned, out, onBuy }: Props) {
  const [art, setArt] = useState<'dark' | 'light'>('dark');
  const stock = minted && gen0Stock(minted);
  const missing = useMemo(() => (owned ? Array.from({ length: out }, (_, i) => i + 1).filter((d) => !owned.has(d)) : null), [owned, out]);
  const have = missing ? out - missing.length : 0;
  const complete = missing?.length === 0;
  const free = packsForSale('free')[0];

  const sale = { busy, tokens, onBuy };
  const item = (c: Gen0Pack) => gen0Item(c, art);
  const elite = item('elite'), bombshell = item('bombshell'), completer = item('completer'), foil = item('foil');
  const big = stock ? stock.legendary.left + stock.mythic.left : null;

  return (
    <div className="ps g0">
      <section aria-labelledby="g0-big">
        <h2 id="g0-big">Go for the big cards</h2>
        <div className="g0-row">
          <Pack {...sale} item={elite} soldOut={big === 0 ? 'Sold out. Every Legendary and Mythic is gone.' : undefined}>
            <p>Every pack has a Legendary or a Mythic, and the other two cards are Rare or better. Each Mythic is a one of one.</p>
            <Odds label="First card" rates={elite.hitRates!} />
            <Odds label="Other two cards" rates={elite.rates} />
            {stock && <p className="g0-left"><b>{stock.mythic.left.toLocaleString()}</b> Mythics and <b>{stock.legendary.left.toLocaleString()}</b> Legendaries left</p>}
          </Pack>
          <Pack {...sale} item={bombshell}>
            <p>Gen 0 songs in Bombshell art. <button type="button" className="g0-link" onClick={() => setArt(art === 'dark' ? 'light' : 'dark')}>Show the {art === 'dark' ? 'light' : 'dark'} pack</button></p>
            <Odds label="Each card" rates={bombshell.rates} />
          </Pack>
        </div>
      </section>

      <section aria-labelledby="g0-set">
        <h2 id="g0-set">Fill out your set</h2>
        {missing && (
          <div className="g0-progress">
            <p><b>{have}</b> of {out} songs{complete ? '. Your Gen 0 set is complete!' : `, ${missing.length} to go`}</p>
            <div role="progressbar" aria-label="Gen 0 songs you own" aria-valuemin={0} aria-valuemax={out} aria-valuenow={have}><span style={{ width: `${(have / out) * 100}%` }} /></div>
          </div>
        )}
        <div className="g0-row">
          <Pack {...sale} item={completer} cover={missing?.length ? getPackCoverFallback(missing[0]) : undefined} soldOut={complete ? 'You own every song, so there’s nothing left to fill.' : undefined}>
            <p>Only songs you don’t own yet, and never the same one twice. If you’re missing fewer than three, the spare cards are Rare or better.</p>
            <Odds label="Each card" rates={completer.rates} />
          </Pack>
          <Pack {...sale} item={foil}>
            <p>Any of the 365 songs. The cheapest way to start a set.</p>
            <Odds label="Each card" rates={foil.rates} />
          </Pack>
        </div>
      </section>

      <section className="g0-free" aria-label="Daily free card">
        <p><b>Free card every day.</b> One random Gen 0 card, on the house.</p>
        <button type="button" className="ps-buy" disabled={busy || freeTaken} onClick={() => onBuy(free)}>{freeTaken ? 'Come back tomorrow' : 'Open today’s free card'}</button>
      </section>

      <section aria-labelledby="g0-left">
        <h2 id="g0-left">What’s left</h2>
        {failed && !minted && <p role="alert">Couldn’t load how many are left. Reload to try again.</p>}
        {stock && (
          <>
            <p className="ps-total"><b>{cardsLeft(stock).toLocaleString()}</b> Gen 0 cards left</p>
            <ul className="ps-tiers">
              {TIERS.map((r) => <li key={r}><i data-rarity={r} /><span>{title(r)}</span><b>{stock[r].left.toLocaleString()}</b></li>)}
            </ul>
          </>
        )}
        <p className="ps-note">All four packs draw from these cards. If you open 25 cards in a row with nothing Rare, the next one is Rare or better. When a rarity runs out, the next one down takes its place.</p>
      </section>
    </div>
  );
}
