/**
 * Gen1WeeklySong.tsx: this week's new song, with its free card to claim.
 * Shows nothing until Gen 1 is out, or in a week without an announced song.
 */
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import Card from './Card';
import { currentWeeklySong, gen1Label, gen1Number, weeklyCardId } from '../lib/gen1';
import { claimWeeklySong, weeklyVaultCard } from '../services/vaultService';
import { useAuthStore } from '../store/useAuthStore';
import { useVaultStore } from '../store/useVaultStore';
import { audioManager } from '../game/audio';

export function Gen1WeeklySong() {
  const user = useAuthStore((s) => s.user);
  const setShowAuthModal = useAuthStore((s) => s.setShowAuthModal);
  const collection = useVaultStore((s) => s.collection);
  const [, setLocation] = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const weekly = currentWeeklySong();
  if (!weekly) return null;
  const { week, song } = weekly;
  const id = weeklyCardId(week);
  const owned = collection.find((c) => c?.cardId === id);
  const card = owned?.card ?? weeklyVaultCard(id, 'uncommon')!;
  const number = gen1Number(card.day);

  const claim = async () => {
    if (!user) { setShowAuthModal(true); return; }
    setBusy(true); setError('');
    try {
      const mine = await claimWeeklySong(week);
      const vault = useVaultStore.getState();
      vault.addToCollection([mine]);
      audioManager.playSfx('open_chest', 0.9);
      vault.startReveal([mine], {
        category: 'daily_claim', label: song.title, icon: '★', accent: '#ffe11c',
        gradient: 'linear-gradient(145deg, #ff1b5e, #1673ff)', price: 'FREE', cardCount: 1,
        revealType: 'cinematic', redirectPath: `/play/audius-${song.slug}`,
      });
      setLocation('/vault/reveal');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not claim the card. Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <section aria-labelledby="weekly-title" className="w-full max-w-4xl mx-auto grid gap-6 sm:grid-cols-[minmax(0,260px)_1fr] items-center p-5 sm:p-7 rounded-xl text-left"
      style={{ background: 'linear-gradient(115deg, #ff1b5e, #ff7a00 30%, #4416c9 62%, #1673ff)' }}>
      <div className="w-full max-w-[260px] mx-auto"><Card card={card} edition={owned?.edition} interactive onPlay={() => setLocation(`/play/audius-${song.slug}`)} onInfo={() => setLocation(`/song/audius-${song.slug}`)} /></div>
      <div className="grid gap-3 justify-items-start text-white">
        <p className="text-sm font-bold">New song, week {week}</p>
        <h2 id="weekly-title" className="text-4xl sm:text-5xl leading-tight m-0" style={{ fontFamily: 'Anton, Impact, sans-serif' }}>{song.title}</h2>
        {number && <p className="text-xs opacity-90 break-words">{gen1Label(song.title, number)}</p>}
        <p className="text-base">{owned ? 'This one is in your vault.' : 'One free card for every player, this week only. Your rarity is a surprise, and 1 in 20 is a Daily Mythic while they last.'}</p>
        <div className="flex flex-wrap gap-3">
          {!owned && (
            <button type="button" onClick={claim} disabled={busy} className="min-h-[48px] px-6 rounded-md font-bold text-black cursor-pointer disabled:opacity-60" style={{ background: '#ffe11c' }}>
              {busy ? 'Getting your card…' : 'Get the free card'}
            </button>
          )}
          <Link href={`/play/audius-${song.slug}`} className="min-h-[48px] px-6 rounded-md font-bold inline-flex items-center border-2 border-white text-white">Play the level</Link>
        </div>
        {error && <p role="alert" className="font-bold">{error}</p>}
      </div>
    </section>
  );
}
