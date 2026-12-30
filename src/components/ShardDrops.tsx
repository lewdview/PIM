import { useEffect, useMemo, useState } from 'react';
import { fetchAllCards, mapEdgeCards, type OwnedCard } from '../services/vaultService';
import Card from './Card';
import { SONG_SHARDS_NEEDED } from '../store/useVaultStore';
import { useSmartCoverArt } from '../utils/rarityArtwork';

interface Drop { day: number; added: number; total: number; done: boolean }

/** One line per song these pulls dropped shards on, finished cards first. */
export function shardDrops(cards: OwnedCard[]): Drop[] {
  const byDay = new Map<number, Drop>();
  for (const { shards: s } of cards) {
    if (!s) continue;
    const d = byDay.get(s.day) ?? { day: s.day, added: 0, total: 0, done: false };
    byDay.set(s.day, { day: s.day, added: d.added + s.added, total: Math.max(d.total, s.total), done: d.done || s.total >= SONG_SHARDS_NEEDED });
  }
  return [...byDay.values()].sort((a, b) => Number(b.done) - Number(a.done) || b.total - a.total);
}

function Cover({ url }: { url: string }) {
  const { src, handleError } = useSmartCoverArt(url, 'common');
  return src ? <img src={src} alt="" onError={handleError} className="w-12 h-12 object-cover shrink-0" /> : <span className="w-12 h-12 shrink-0 bg-white/10" />;
}

export default function ShardDrops({ cards, max = 8 }: { cards: OwnedCard[]; max?: number }) {
  const drops = useMemo(() => shardDrops(cards), [cards]);
  const [songs, setSongs] = useState<Map<number, { title: string; cover: string }>>(new Map());
  useEffect(() => {
    let alive = true;
    void fetchAllCards().then((all) => {
      if (alive) setSongs(new Map(all.filter((c) => c.id === `card-${c.day}`).map((c) => [c.day, { title: c.title, cover: c.coverUrl }])));
    });
    return () => { alive = false; };
  }, []);
  const [finished, setFinished] = useState<OwnedCard[]>([]);
  useEffect(() => {
    let alive = true;
    void mapEdgeCards(cards.flatMap((c) => (c.shards?.card ? [c.shards.card] : []))).then((f) => { if (alive) setFinished(f); });
    return () => { alive = false; };
  }, [cards]);
  if (drops.length === 0) return null;
  const done = drops.filter((d) => d.done).length;
  const shown = drops.filter((d) => !d.done).slice(0, max);
  const more = drops.length - done - shown.length;
  return (
    <section aria-label="Shards" className="w-full border border-white/20 bg-black/60 p-4 text-left">
      <h3 className="m-0 text-lg font-bold text-white">{done === 0 ? 'Shards for songs you’re missing' : done === 1 ? 'You finished a card!' : `You finished ${done} cards!`}</h3>
      <p className="m-0 mt-1 mb-2 text-sm leading-snug text-white/75">{done ? 'You can’t buy these. Ten shards made it yours, and now you can play it.' : 'Ten shards make a Shard card. You can’t buy them, only finish them.'}</p>
      {finished.length > 0 && (
        <div className="flex flex-wrap justify-center gap-4 py-3">
          {finished.map((f) => <a key={f.id} href={`/song/card-${f.card.day}`} aria-label={`Open ${f.card.title}`} className={finished.length > 2 ? 'w-[128px]' : 'w-[190px]'}><Card card={f.card} edition={f.edition} interactive={false} /></a>)}
        </div>
      )}
      <ul className="list-none m-0 p-0">
        {shown.map((d) => {
          const song = songs.get(d.day);
          return (
            <li key={d.day} className="flex items-center gap-3 py-2 border-t border-white/10 first:border-t-0">
              {song ? <Cover url={song.cover} /> : <span className="w-12 h-12 shrink-0 bg-white/10" />}
              <span className="flex-1 min-w-0">
                <b className="block truncate text-sm text-white">{song?.title ?? `Day ${d.day}`}</b>
                <span className="block h-1.5 mt-1.5 bg-white/15" aria-hidden="true">
                  <span className="block h-full" style={{ width: `${d.total * 10}%`, background: '#FFC21A' }} />
                </span>
              </span>
              <span className="shrink-0 text-sm text-white tabular-nums">+{d.added}, {d.total} of {SONG_SHARDS_NEEDED}</span>
            </li>
          );
        })}
      </ul>
      {more > 0 && <p className="m-0 mt-2 text-sm text-white/75">And {more} more {more === 1 ? 'song' : 'songs'}.</p>}
    </section>
  );
}
