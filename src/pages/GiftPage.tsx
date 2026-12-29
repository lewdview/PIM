/**
 * GiftPage.tsx: /gift/CODE, where a friend opens the free pack someone sent them.
 */
import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import FoilPackFace from '../components/foil/FoilPackFace';
import { openGift, peekGift, type GiftInfo } from '../services/giftService';
import { useAuthStore } from '../store/useAuthStore';
import { useVaultStore } from '../store/useVaultStore';
import { audioManager } from '../game/audio';
import { getGen1Day } from '../lib/gen1';
import { PACK_CONFIGS } from '../utils/rarity';
import { getPackCoverFallback } from '../utils/cardVariants';
import './giftPage.css';

export default function GiftPage() {
  const code = (useParams<{ code: string }>().code ?? '').toLowerCase();
  const [, setLocation] = useLocation();
  const user = useAuthStore((s) => s.user);
  const signedIn = !!user && !user.is_anonymous;
  const [info, setInfo] = useState<GiftInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const wax = getGen1Day() > 0;
  const category = wax ? 'wax' : 'foil';
  const cfg = PACK_CONFIGS[category], tier = cfg.tiers[0];
  const cover = tier.coverImage ?? getPackCoverFallback(category);

  useEffect(() => { peekGift(code).then(setInfo).catch(() => setError('Couldn’t load this pack. Check your connection and reload.')); }, [code]);

  const open = async () => {
    setBusy(true); setError('');
    try {
      const cards = await openGift(code);
      useVaultStore.getState().addToCollection(cards);
      audioManager.playSfx('open_chest', 0.9);
      useVaultStore.getState().startReveal(cards, {
        category, size: tier.size, label: cfg.label, icon: cfg.icon, accent: cfg.accent, gradient: cfg.gradient,
        price: 'FREE', cardCount: cards.length, coverImage: cover, revealType: 'cinematic', redirectPath: `/next-vault?gen=${wax ? 1 : 0}`,
      });
      setLocation('/vault/reveal');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t go through. Try again.');
      setBusy(false);
    }
  };

  // The person who already opened it may be back for the cards, so only the server says no to them.
  const gone = info && (!info.found ? 'That link doesn’t match a pack.' : info.expired ? 'This link has run out. Ask your friend for a new one.' : '');
  return (
    <main className="gift">
      <div className="gift-pack"><FoilPackFace accent={cfg.accent} label={cfg.label} coverUrl={cover} category={category} fullArt={wax} cardCount={tier.cardCount} interactive hideStickers /></div>
      <div className="gift-info">
        <h1>{info?.found && info.from ? `${info.from} sent you a free pack` : 'A friend sent you a free pack'}</h1>
        <p>{tier.cardCount} cards from PIM. Every card is a real song by th3scr1b3, and you can play it as a rhythm game.</p>
        {gone ? <p role="alert">{gone}</p>
          : signedIn ? <button type="button" onClick={open} disabled={busy || !info}>{busy ? 'Opening…' : 'Open my pack'}</button>
          : <button type="button" onClick={() => useAuthStore.getState().setShowAuthModal(true)}>Sign in to open it</button>}
        {!gone && !signedIn && <p className="gift-note">It’s free. An email is all you need, so your cards are kept for you.</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  );
}
