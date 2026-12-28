/**
 * Gen1Storefront.tsx: the Gen 1 shop. This week's free song card, then the wax pack with its price,
 * what's left and the odds. Before Gen 1 is out it shows when the shop opens, and nothing can be bought.
 */
import { Gen1WeeklySong } from '../../components/Gen1WeeklySong';
import { GEN1_LAUNCH } from '../../utils/dayCalc';
import { cardsLeft, gen1Stock, packDay, toppersLeft, waxCardIds, type Minted } from '../../lib/packStock';
import { PACK_CONFIGS } from '../../utils/rarity';
import { getPackCoverFallback } from '../../utils/cardVariants';
import { FOIL_PRIZES } from '../../lib/waxFoils';
import { MYTHICS, MYTHIC_ODDS } from '../../lib/gen1Mythics';
import type { PitPack } from './clawPits';
import Card from '../../components/Card';
import { weeklyVaultCard } from '../../services/vaultService';
import './packStore.css';

const TIERS = ['common', 'uncommon', 'rare', 'legendary'] as const;
const NAMES = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', legendary: 'Legendary' };

function waxPack(size: 'single' | 'box'): PitPack {
  const cfg = PACK_CONFIGS.wax, tier = cfg.tiers.find((t) => t.size === size)!;
  return {
    id: `wax:${size}`, category: 'wax', size, label: tier.label ?? cfg.label, description: cfg.description, icon: cfg.icon, accent: cfg.accent,
    gradient: cfg.gradient, cardCount: tier.cardCount, price: tier.price, priceValue: tier.priceValue, currency: 'usd',
    coverImage: (tier as { coverImage?: string }).coverImage ?? getPackCoverFallback('wax'),
  };
}

interface Props { minted: Minted | null; failed: boolean; busy: boolean; onBuy: (pack: PitPack) => void }

export default function Gen1Storefront({ minted, failed, busy, onBuy }: Props) {
  const pack = waxPack('single');
  const box = waxPack('box');
  const open = packDay() > 0;
  // Before launch, show what day 1 will hold.
  const day = Math.max(1, packDay());
  const stock = minted && gen1Stock(minted, day);
  const total = stock ? cardsLeft(stock) : 0;
  const packs = Math.floor(total / pack.cardCount);
  const songs = waxCardIds(day).length;
  // One Box Topper goes in every box, so they decide how many boxes there are.
  const toppers = minted && toppersLeft(minted, day);
  const boxes = toppers ? Math.min(toppers.reduce((n, t) => n + t.left, 0), Math.floor(total / 120)) : 0;
  const opens = new Date(GEN1_LAUNCH).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  return (
    <div className="ps">
      <Gen1WeeklySong />
      <section className="ps-wax" aria-labelledby="wax-title">
        <img className="ps-wrapper" src={pack.coverImage} alt="Gen 1 wax pack" width={750} height={1050} />
        <div className="ps-info">
          <h2 id="wax-title">Gen 1 wax pack</h2>
          <p className="ps-price"><b>{pack.price}</b> for {pack.cardCount} cards</p>
          <p>Five random cards. All 365 songs are in packs from the first night, and each week’s new song joins on its Friday.</p>
          {stock && (
            <dl className="ps-left">
              <div><dt>Packs left</dt><dd>{packs.toLocaleString()}</dd></div>
              <div><dt>Cards left</dt><dd>{total.toLocaleString()}</dd></div>
            </dl>
          )}
          {failed && !minted && <p role="alert">Couldn’t load how many are left. Reload to try again.</p>}
          <button type="button" className="ps-buy" disabled={!open || busy || !stock || packs < 1} onClick={() => onBuy(pack)}>
            {!open ? `Opens ${opens}` : stock && packs < 1 ? 'Sold out' : busy ? 'Opening checkout…' : `Buy a pack for ${pack.price}`}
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
        <p className="ps-foil"><b>Foil sticks:</b> every Legendary in a wax pack comes with a foil stick to rub, and every stick wins. {(Object.values(FOIL_PRIZES)).map((p) => `${p.name[0].toUpperCase()}${p.name.slice(1)} ${p.chance}%`).join(', ')}.</p>
        <p className="ps-note">Every number is a real copy. When a song’s run is gone, it isn’t printed again.</p>
        <p className="ps-foil"><b>Mythics:</b> {MYTHIC_ODDS.pack} packs has one in place of its lowest card, while any are left. {Object.values(MYTHICS).filter((m) => m.numbered && Date.parse(m.opens) <= Math.max(Date.now(), GEN1_LAUNCH)).map((m) => m.title).join(' and ')} {open ? 'are out now' : 'come first'}. Packs you buy hold Wax Reflectors, ten of each song. Packs you win hold the Free Pack finish, 25 of each.</p>
      </section>

      <section className="ps-box" aria-labelledby="box-title">
        <img className="ps-boximg" src="/data/gen1/hobby-box.webp" alt="Gen 1 hobby box" />
        <div className="ps-info">
          <h2 id="box-title">Gen 1 hobby box</h2>
          <p className="ps-price"><b>{box.price}</b> for 24 wax packs and a Box Topper</p>
          <p>Every box has one Box Topper: a new song’s card up to four weeks before it comes out, and it plays right away. Only ten are made for each song.</p>
          <p>{MYTHIC_ODDS.box} boxes also has a Hobby Gold Mythic while any are left. Five of each song, found nowhere else.</p>
          {toppers && <dl className="ps-left"><div><dt>Boxes left</dt><dd>{boxes.toLocaleString()}</dd></div></dl>}
          <button type="button" className="ps-buy" disabled={!open || busy || !toppers || boxes < 1} onClick={() => onBuy(box)}>
            {!open ? `Opens ${opens}` : toppers && boxes < 1 ? 'Sold out until the next new song' : busy ? 'Opening checkout…' : `Buy a box for ${box.price}`}
          </button>
        </div>
        {toppers && toppers.length > 0 && (
          <ul className="ps-toppers" aria-label="Box Toppers in boxes now">
            {toppers.map((t) => (
              <li key={t.id}><Card card={weeklyVaultCard(t.id, 'legendary')!} interactive={false} /><p>Week {t.week}<b>{t.left} of 10 left</b></p></li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
