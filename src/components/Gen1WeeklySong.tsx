/**
 * Gen1WeeklySong.tsx: this week's new song, with its free card to claim.
 * Shows nothing until Gen 1 is out, or in a week without an announced song.
 *
 * It leads the home page and the shop until the player claims it (useWeeklyLeads), then moves down the page.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import Card from './Card';
import { currentWeeklySong, gen1Label, gen1Number, weeklyCardId } from '../lib/gen1';
import { claimWeeklySong, weeklyVaultCard, type OwnedCard } from '../services/vaultService';
import { useAuthStore } from '../store/useAuthStore';
import { useVaultStore } from '../store/useVaultStore';
import { audioManager } from '../game/audio';

const claimedKey = (userId: string, week: number) => `weekly_claimed_${userId}_${week}`;
const remembered = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };

/** The free copy of a week's song, if this player has claimed it. A copy won some other way doesn't count. */
const claimedCopy = (collection: readonly (OwnedCard | null)[], week: number) =>
  collection.find((c) => c?.cardId === weeklyCardId(week) && c.source === 'weekly_claim') ?? null;

/**
 * True while this week's new song still has a free card for this player, so it goes above the daily card.
 * The claim is remembered on the device, so the page doesn't jump while the vault loads.
 */
export function useWeeklyLeads(): boolean {
  const userId = useAuthStore((s) => s.user?.id);
  const collection = useVaultStore((s) => s.collection);
  const week = currentWeeklySong()?.week;
  const claimed = !!userId && !!week && !!claimedCopy(collection, week);
  useEffect(() => {
    if (claimed && userId && week) try { localStorage.setItem(claimedKey(userId, week), '1'); } catch { /* private mode */ }
  }, [claimed, userId, week]);
  if (!week) return false;
  return !userId || !(claimed || remembered(claimedKey(userId, week)));
}

/** This week's new song and its free claim, or null when there isn't one. Shared by every place that offers the card. */
function useWeeklyClaim() {
  const user = useAuthStore((s) => s.user);
  const setShowAuthModal = useAuthStore((s) => s.setShowAuthModal);
  const collection = useVaultStore((s) => s.collection);
  const [, setLocation] = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const weekly = currentWeeklySong();
  if (!weekly) return null;
  const { week, song } = weekly;
  const owned = user ? claimedCopy(collection, week) : null;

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
  return { week, song, owned, busy, error, claim };
}

/** The same card as a slim row, for the quick grab page behind the logo. */
export function WeeklyGrab() {
  const weekly = useWeeklyClaim();
  if (!weekly) return null;
  const { week, song, owned, busy, error, claim } = weekly;
  return (
    <section className="sh-weekly" aria-labelledby="weekly-grab">
      {song.art && <img src={song.art.poster} alt="" width={96} height={96} />}
      <div className="sh-weekly-text">
        <span>New song, week {week}</span>
        <h2 id="weekly-grab">{song.title}</h2>
        <p>{owned ? 'Your free card is in the vault.' : 'One free card for every player, this week only.'}</p>
        {error && <p role="alert"><b>{error}</b></p>}
      </div>
      <div className="sh-weekly-actions">
        {!owned && <button type="button" className="btn-3d" data-tone="gold" data-size="sm" onClick={claim} disabled={busy}>{busy ? 'Getting your card…' : 'Claim free'}</button>}
        <Link href={`/play/audius-${song.slug}`} className="btn-3d" data-tone="quiet" data-size="sm">Play</Link>
      </div>
    </section>
  );
}

export function Gen1WeeklySong() {
  const weekly = useWeeklyClaim();
  const [, setLocation] = useLocation();
  if (!weekly) return null;
  const { week, song, owned, busy, error, claim } = weekly;
  const card = owned?.card ?? weeklyVaultCard(weeklyCardId(week), 'uncommon')!;
  const number = gen1Number(card.day);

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
            <button type="button" onClick={claim} disabled={busy} className="min-h-[48px] px-6 rounded-md font-bold text-black cursor-pointer disabled:opacity-60" style={{ background: '#ffe11c', color: '#000' }}>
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
