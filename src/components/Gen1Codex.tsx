/**
 * Gen1Codex.tsx: the codex's Gen 1 deck. Every Gen 1 card in Gen 1 order, with the player's best copy on
 * show, which rarities they have, and how many of the ten Legendary pieces they've found.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import Card from './Card';
import { fetchAllCards, findCardWithFallback, type OwnedCard, type VaultCard } from '../services/vaultService';
import { useVaultStore } from '../store/useVaultStore';
import { dayRouteId, gen1Number, isBoxTopper, isGen1Card, legendaryPiece } from '../lib/gen1';
import { waxCardIds } from '../lib/packStock';
import './Gen1Codex.css';

const TIERS = ['common', 'uncommon', 'rare', 'legendary'] as const;
const PAGE = 24;
const day = (id: string) => Number(id.slice(7));

export default function Gen1Codex() {
  const [, setLocation] = useLocation();
  const collection = useVaultStore((s) => s.collection);
  const [pool, setPool] = useState<VaultCard[] | null>(null);
  const [show, setShow] = useState<'all' | 'owned' | 'missing'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => { fetchAllCards().then(setPool); }, []);
  useEffect(() => { setPage(0); }, [show, search]);

  const owned = useMemo(() => {
    const map = new Map<string, OwnedCard[]>();
    for (const c of collection) if (isGen1Card(c)) map.set(c.cardId, [...(map.get(c.cardId) ?? []), c]);
    return map;
  }, [collection]);

  const cards = useMemo(() => {
    if (!pool) return [];
    // Box Toppers only appear once you have one.
    const ids = [...waxCardIds(), ...[...owned.keys()].filter((id) => isBoxTopper(day(id)))];
    return ids
      .map((id) => ({ id, n: gen1Number(day(id))!, card: findCardWithFallback(pool, id, 'common'), copies: owned.get(id) ?? [] }))
      .sort((a, b) => a.n.day - b.n.day || a.n.side.localeCompare(b.n.side));
  }, [pool, owned]);

  const q = search.trim().toLowerCase();
  const list = cards.filter((c) => (show === 'all' || (show === 'owned') === c.copies.length > 0) && (!q || c.card.title.toLowerCase().includes(q) || String(c.n.day) === q));
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const have = cards.filter((c) => c.copies.length > 0).length;

  if (!pool) return <p className="p-8 text-center">Loading Gen 1…</p>;
  return (
    <section className="g1x" aria-label="Gen 1 deck">
      <p className="g1x-sum"><b>{have.toLocaleString()}</b> of {cards.length.toLocaleString()} Gen 1 cards found</p>
      <div className="g1x-bar">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Song name or Gen 1 day" aria-label="Search Gen 1 cards" />
        {(['all', 'owned', 'missing'] as const).map((f) => (
          <button key={f} type="button" aria-pressed={show === f} onClick={() => setShow(f)}>{f === 'all' ? 'All' : f === 'owned' ? 'Owned' : 'Missing'}</button>
        ))}
      </div>
      {list.length === 0 && <p>No cards match. Clear the search or pick All.</p>}
      <ul className="g1x-grid">
        {list.slice(page * PAGE, (page + 1) * PAGE).map(({ id, card, copies }) => {
          const rank = (c: OwnedCard) => (c.card.rarity === 'mythic' ? TIERS.length : TIERS.indexOf(c.card.rarity as typeof TIERS[number]));
          const best = [...copies].sort((a, b) => rank(b) - rank(a))[0];
          const pieces = new Set(copies.filter((c) => c.card.rarity === 'legendary').map((c) => legendaryPiece(c.edition))).size;
          const play = () => setLocation(`/play/${dayRouteId(day(id))}`);
          const info = () => setLocation(`/song/${id}?from=codex`);
          return (
            <li key={id}>
              <div className={best ? undefined : 'is-missing'}><Card card={best?.card ?? card} edition={best?.edition} interactive={false} /></div>
              <p className="g1x-title">{card.title}</p>
              {isBoxTopper(day(id)) ? <p className="g1x-tiers">Box Topper, {copies.length} of 10</p> : (
                <p className="g1x-tiers">
                  {TIERS.map((r) => {
                    const got = copies.some((c) => c.card.rarity === r);
                    return <i key={r} data-rarity={r} className={got ? 'got' : ''} role="img" aria-label={`${r}: ${got ? 'owned' : 'not owned'}`} />;
                  })}
                  {pieces > 0 && <span>{pieces} of 10 pieces</span>}
                </p>
              )}
              <div className="g1x-acts">
                {best && <button type="button" onClick={play}>Play PIM</button>}
                <button type="button" onClick={info}>Info</button>
              </div>
            </li>
          );
        })}
      </ul>
      {pages > 1 && (
        <nav className="g1x-pages" aria-label="Pages">
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <span>{page + 1} of {pages}</span>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}
