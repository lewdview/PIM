/**
 * Gen1Storefront.tsx: the Gen 1 shop. This week's free song card, then the wax pack with its price,
 * what's left and the odds. Before Gen 1 is out it shows when the shop opens, and nothing can be bought.
 */
import { Gen1WeeklySong } from '../../components/Gen1WeeklySong';
import { GEN1_LAUNCH } from '../../utils/dayCalc';
import { cardsLeft, gen1Stock, packsLeft, packDay, waxCardIds, type Minted } from '../../lib/packStock';
import { PACK_CONFIGS } from '../../utils/rarity';
import { getPackCoverFallback } from '../../utils/cardVariants';
import type { PitPack } from './clawPits';
import './packStore.css';

const TIERS = ['common', 'uncommon', 'rare', 'legendary'] as const;
const NAMES = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', legendary: 'Legendary' };

function waxPack(): PitPack {
  const cfg = PACK_CONFIGS.wax, tier = cfg.tiers[0];
  return {
    id: 'wax:single', category: 'wax', size: 'single', label: cfg.label, description: cfg.description, icon: cfg.icon, accent: cfg.accent,
    gradient: cfg.gradient, cardCount: tier.cardCount, price: tier.price, priceValue: tier.priceValue, currency: 'usd',
    coverImage: (tier as { coverImage?: string }).coverImage ?? getPackCoverFallback('wax'),
  };
}

interface Props { minted: Minted | null; failed: boolean; busy: boolean; onBuy: (pack: PitPack) => void }

export default function Gen1Storefront({ minted, failed, busy, onBuy }: Props) {
  const pack = waxPack();
  const open = packDay() > 0;
  // Before launch, show what day 1 will hold.
  const day = Math.max(1, packDay());
  const stock = minted && gen1Stock(minted, day);
  const total = stock ? cardsLeft(stock) : 0;
  const packs = open && minted ? packsLeft('wax', pack.cardCount, minted) : Math.floor(total / pack.cardCount);
  const songs = waxCardIds(day).length;
  const opens = new Date(GEN1_LAUNCH).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  return (
    <div className="ps">
      <Gen1WeeklySong />
      <section className="ps-wax" aria-labelledby="wax-title">
        <img className="ps-wrapper" src={pack.coverImage} alt="Gen 1 wax pack" width={750} height={1020} />
        <div className="ps-info">
          <h2 id="wax-title">Gen 1 wax pack</h2>
          <p className="ps-price"><b>{pack.price}</b> for {pack.cardCount} cards</p>
          <p>{open
            ? `Five random cards from the ${songs} Gen 1 songs out so far. Another song joins every day.`
            : `Five random cards from the Gen 1 songs that are out. The first ${songs} come out on opening night, and another joins every day.`}</p>
          {stock && (
            <dl className="ps-left">
              <div><dt>Packs left</dt><dd>{packs.toLocaleString()}</dd></div>
              <div><dt>Cards left</dt><dd>{total.toLocaleString()}</dd></div>
            </dl>
          )}
          {failed && !minted && <p role="alert">Couldn’t load how many are left. Reload to try again.</p>}
          <button type="button" className="ps-buy" disabled={!open || busy || !stock || packs < 1} onClick={() => onBuy(pack)}>
            {!open ? `Opens ${opens}` : stock && packs < 1 ? 'Sold out until the next song' : busy ? 'Opening checkout…' : `Buy a pack for ${pack.price}`}
          </button>
        </div>
        {stock && (
          <table className="ps-odds">
            <caption>Chance for each card in the pack</caption>
            <thead><tr><th scope="col">Rarity</th><th scope="col">Chance</th><th scope="col">Left</th><th scope="col">Per song</th></tr></thead>
            <tbody>
              {TIERS.map((r) => (
                <tr key={r}>
                  <th scope="row"><i data-rarity={r} />{NAMES[r]}</th>
                  <td>{total ? (stock[r].left / total * 100).toFixed(1) : '0'}%</td>
                  <td>{stock[r].left.toLocaleString()}</td>
                  <td>{(stock[r].run / songs).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="ps-note">Every number is a real copy. When a song’s run is gone, it isn’t printed again. Packs don’t hold Mythics.</p>
      </section>
    </div>
  );
}
