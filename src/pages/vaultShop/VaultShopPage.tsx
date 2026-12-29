import { songRouteId } from '../../lib/gen1';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLocation } from 'wouter';
import { Clock, Gift, Play, Zap } from 'lucide-react';
import Card from '../../components/Card';
import PaymentSelectModal from '../../components/PaymentSelectModal';
import { useVaultStore } from '../../store/useVaultStore';
import { useLoadingToast } from '../../store/useLoadingToast';
import { useAuthStore } from '../../store/useAuthStore';
import { useLiveClaimCount } from '../../hooks/useLiveClaimCount';
import { audioManager } from '../../game/audio';
import { getCurrentDay, getFeaturedDay, getTimeUntilNextDay } from '../../utils/dayCalc';
import { loadCatalog } from '../../game/api';
import { payWithCrypto } from '../../services/coinbaseService';
import {
  getDropCard, hasClaimedToday, claimDailyCard, silentClaimGuestDailyCard,
  purchasePack, buyWithSparks, hasClaimedFreePackToday,
  createStripeCheckoutSession, redirectToStripeCheckout,
  type OwnedCard,
} from '../../services/vaultService';
import PrizeCounter, { type CounterTab } from './PrizeCounter';
import Gen1Storefront from './Gen1Storefront';
import Gen0Storefront from './Gen0Storefront';
import GiftPanel from './GiftPanel';
import { usePackStock } from '../../hooks/usePackStock';
import { getGen1Day } from '../../lib/gen1';
import { isPackOnSale } from '../../utils/rarity';
import { type PitPack } from './clawPits';
import '../../styles/vaultShop.css';

export default function VaultShopPage() {
  const [, setLocation] = useLocation();
  const user = useAuthStore(s => s.user);
  const {
    dailyCard, hasClaimed, tokenBalance, loadVaultData, setDailyCard, setHasClaimed,
    startReveal, addToCollection, collection,
  } = useVaultStore();
  const today = getFeaturedDay();

  const [freeTaken, setFreeTaken] = useState(false);
  const [paying, setPaying] = useState(false);
  const [checkout, setCheckout] = useState<{ pack: PitPack; resolve: (cards: OwnedCard[] | null) => void } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [counterTab, setCounterTab] = useState<CounterTab>('sparks');

  // Gen 1 leads once it's out. ?gen=0 or ?gen=1 opens a tab directly.
  const gen1Out = getGen1Day() > 0;
  const [gen, setGen] = useState<0 | 1>(() => {
    const asked = new URLSearchParams(window.location.search).get('gen');
    return asked === '0' ? 0 : asked === '1' || gen1Out ? 1 : 0;
  });
  const { minted, failed: stockFailed } = usePackStock();

  const [songId, setSongId] = useState<string | null>(null);
  const { count: claimedCount, optimisticIncrement } = useLiveClaimCount(today);
  const [countdown, setCountdown] = useState(getTimeUntilNextDay());

  useEffect(() => { hasClaimedFreePackToday().then(setFreeTaken); }, []);
  // Old 99¢ claw checkouts returned here; the claw has its own page now.
  useEffect(() => {
    const q = window.location.search;
    if (q.includes('claw_session=')) setLocation(`/bonus-claw${q}`);
  }, [setLocation]);
  useEffect(() => {
    const t = setInterval(() => setCountdown(getTimeUntilNextDay()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const card = await getDropCard(today);
      if (!alive) return;
      setDailyCard(card);
      setHasClaimed(await hasClaimedToday(today));
      await loadVaultData();
      try {
        const catalog = await loadCatalog();
        const matched = catalog.find(s => s.day === today) || catalog.find(s => s.id === card?.id);
        if (alive && matched) setSongId(matched.id);
      } catch (err) {
        console.error('Catalog load failed:', err);
      }
    })();
    return () => { alive = false; };
  }, [today, setDailyCard, setHasClaimed, loadVaultData]);

  // ===== Daily drop =====
  const handleClaim = useCallback(async () => {
    if (hasClaimed) return;
    useLoadingToast.getState().show('Claiming today’s drop…');
    try {
      const owned = user ? await claimDailyCard(today) : await silentClaimGuestDailyCard(today);
      useLoadingToast.getState().hide();
      if (!owned) { setToast('Couldn’t claim today’s drop. It may already be on this account.'); return; }
      addToCollection([owned]);
      setHasClaimed(true);
      optimisticIncrement();
      audioManager.playSfx('open_chest', 0.9);
      startReveal([owned], {
        category: 'daily_claim', label: 'Daily Drop', icon: '⭐',
        accent: '#3b82f6', gradient: 'linear-gradient(145deg, #0a192f, #020c1b)',
        price: 'FREE', cardCount: 1, revealType: 'cinematic', redirectPath: `/play/${songRouteId(owned.cardId)}`,
      });
      setLocation('/vault/reveal');
    } catch (err: any) {
      useLoadingToast.getState().hide();
      setToast(`Couldn’t claim today’s drop: ${err?.message || err}`);
    }
  }, [hasClaimed, user, today, addToCollection, setHasClaimed, optimisticIncrement, startReveal, setLocation]);

  // ===== Prize checkout =====
  /**
   * Charge for one pack.
   * Resolves with the cards, or null if nothing was bought (no charge).
   */
  const buy = useCallback(async (pack: PitPack): Promise<OwnedCard[] | null> => {
    if (!user) { useAuthStore.getState().setShowAuthModal(true); return null; }
    if (pack.currency === 'usd') {
      return new Promise(resolve => setCheckout({ pack, resolve }));
    }
    if (pack.currency === 'spark' && tokenBalance < (pack.sparks ?? 0)) {
      audioManager.playSfx('not_enough', 0.6);
      setCounterTab('sparks');
      document.getElementById('prize-counter')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setToast(`You need ${(pack.sparks ?? 0) - tokenBalance} more V⚡.`);
      return null;
    }
    setPaying(true);
    useLoadingToast.getState().show('Paying…');
    try {
      const cards = pack.currency === 'spark'
        ? await buyWithSparks(pack.category, pack.size)
        : await purchasePack(pack.category, pack.size);
      if (cards === 'insufficient') { setToast('Not enough V⚡ for this pack.'); return null; }
      if (!cards.length) { setToast('That pack didn’t come through. You weren’t charged.'); return null; }
      return cards;
    } catch (err: any) {
      console.error('Pack purchase failed:', err);
      setToast(err?.message || 'That didn’t go through. Try again.');
      return null;
    } finally {
      useLoadingToast.getState().hide();
      setPaying(false);
      loadVaultData();
    }
  }, [user, tokenBalance, loadVaultData]);

  /** Buy a pack and open it straight away. */
  const buyAndOpen = useCallback(async (pack: PitPack) => {
    const cards = await buy(pack);
    if (!cards) return;
    addToCollection(cards);
    audioManager.playSfx('open_chest', 0.8);
    startReveal(cards, {
      category: pack.category, size: pack.size, label: pack.label, icon: pack.icon, accent: pack.accent, gradient: pack.gradient,
      price: pack.price, cardCount: cards.length, coverImage: pack.coverImage, revealType: 'cinematic', redirectPath: `/next-vault?gen=${pack.category === 'wax' ? 1 : 0}`,
      ...(pack.currency === 'spark' ? { showRipAnother: true, sparkCost: pack.sparks } : {}),
    });
    setLocation('/vault/reveal');
  }, [buy, addToCollection, startReveal, setLocation]);

  const closeCheckout = useCallback(() => {
    checkout?.resolve(null);
    setCheckout(null);
  }, [checkout]);

  const handlePaymentSelect = useCallback(async (method: 'crypto' | 'stripe') => {
    if (!checkout) return;
    const { pack, resolve } = checkout;
    setCheckout(null);
    if (method === 'stripe') {
      try {
        useLoadingToast.getState().show('Opening checkout…');
        const res = await createStripeCheckoutSession(pack.category, pack.size);
        useLoadingToast.getState().hide();
        if (res.success && res.checkoutUrl) await redirectToStripeCheckout(res.checkoutUrl);
        else setToast(`Checkout didn’t open. ${res.error || 'Try again.'}`);
      } catch (err: any) {
        useLoadingToast.getState().hide();
        setToast(err?.message || 'Checkout didn’t open. Try again.');
      }
      resolve(null);
      return;
    }
    try {
      if (!isPackOnSale(pack.category)) throw new Error('This pack is no longer on sale.');
      useLoadingToast.getState().show('Confirm in your wallet…');
      const txHash = await payWithCrypto(pack.priceValue);
      if (!txHash) { resolve(null); return; }
      useLoadingToast.getState().show('Verifying transaction…');
      const cards = await purchasePack(pack.category, pack.size, undefined, txHash);
      await loadVaultData();
      resolve(cards.length ? cards : null);
    } catch (err: any) {
      setToast(err?.message || 'Payment failed.');
      resolve(null);
    } finally {
      useLoadingToast.getState().hide();
    }
  }, [checkout, loadVaultData]);

  // Gen 0 days this player has a card for. A Bombshell is its own set.
  const owned = useMemo(() => (user ? new Set(collection.filter((c) => c?.card && c.cardSet !== 'bombshell' && c.cardSet !== 'gen-1').map((c) => c.card.day)) : null), [user, collection]);

  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    <div className="claw-page">
      <div className="claw-room" aria-hidden />

      <header className="claw-top">
        <div>
          <p className="claw-kicker">{gen === 1 ? (gen1Out ? `Day ${getGen1Day()} of 365` : 'Opens soon') : gen1Out ? 'All 365 songs are out' : `Day ${today} of 365`}</p>
          <h1 className="claw-title">{gen === 1 ? 'Gen 1 shop' : 'Gen 0 shop'}</h1>
        </div>
        <div className="claw-top-actions">
          <button
            type="button" className="claw-balance"
            onClick={() => { setCounterTab('sparks'); document.getElementById('prize-counter')?.scrollIntoView({ behavior: 'smooth' }); }}
            title="Get more V⚡"
          >
            <Zap size={16} /> {tokenBalance.toLocaleString()} <span>V⚡</span>
          </button>
          <button type="button" className="claw-chip" onClick={() => setLocation('/bonus-claw')}>🕹️ Bonus claw</button>
          <button type="button" className="claw-chip" onClick={() => setLocation('/arcade')}>
            <Play size={14} /> Arcade
          </button>
        </div>
      </header>

      <div className="ps-tabs" role="tablist" aria-label="Shop">
        <button type="button" role="tab" aria-selected={gen === 1} onClick={() => setGen(1)}>Gen 1</button>
        <button type="button" role="tab" className="is-gen0" aria-selected={gen === 0} onClick={() => setGen(0)}>Gen 0</button>
      </div>

      {gen === 1 && <Gen1Storefront minted={minted} failed={stockFailed} busy={paying || !!checkout} onBuy={buyAndOpen} />}

      {gen === 0 && <Gen0Storefront minted={minted} failed={stockFailed} busy={paying || !!checkout} freeTaken={freeTaken} tokens={tokenBalance} owned={owned} out={getCurrentDay()} onBuy={buyAndOpen} />}

      <main className="claw-layout" style={(gen === 1) === gen1Out ? { gridTemplateColumns: 'minmax(0, 360px)', marginTop: 44 } : { display: 'none' }}>
        {(gen === 1) === gen1Out && <aside className="claw-side">
          <section className="claw-daily">
            <header>
              <h2>Today’s drop</h2>
              <span className="claw-timer"><Clock size={13} /> {pad(countdown.hours)}:{pad(countdown.minutes)}:{pad(countdown.seconds)}</span>
            </header>
            <div className="claw-daily-card">
              {dailyCard ? (
                <Card card={gen1Out ? { ...dailyCard, rarity: 'uncommon', claimedCount } : { ...dailyCard, claimedCount }} interactive={false} showAudio isDailyOrigin={false} onInfo={() => setLocation(`/day/${dailyCard.day}`)} />
              ) : (
                <div className="claw-daily-loading">Loading today’s drop…</div>
              )}
            </div>
            {!hasClaimed ? (
              <button type="button" className="claw-btn claw-btn-gold claw-btn-wide" onClick={handleClaim} disabled={!dailyCard}>
                <Gift size={18} /> Claim free card
              </button>
            ) : (
              <button type="button" className="claw-btn claw-btn-blue claw-btn-wide" onClick={() => setLocation(songId ? `/play/${songId}` : '/arcade')}>
                <Play size={18} /> Play today’s song
              </button>
            )}
            {!gen1Out && <p className="claw-muted claw-center">{claimedCount}/100 claimed today</p>}
          </section>
        </aside>}
      </main>

      <div className="claw-counter-wide"><GiftPanel onMessage={setToast} /></div>

      {gen === 0 && <>
        <div className="claw-counter-wide">
          <PrizeCounter today={getCurrentDay()} tab={counterTab} onTab={setCounterTab} />
        </div>
      </>}

      <AnimatePresence>
        {toast && (
          <motion.div className="claw-toast" role="status" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }}>
            {toast}
          </motion.div>
        )}
      </AnimatePresence>

      {checkout && (
        <PaymentSelectModal
          isOpen
          onClose={closeCheckout}
          onSelect={handlePaymentSelect}
          packLabel={checkout.pack.label}
          price={checkout.pack.price}
          priceValue={checkout.pack.priceValue}
          accent={checkout.pack.accent}
        />
      )}
    </div>
  );
}
