import { songRouteId } from '../../lib/gen1';
import { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLocation, useSearch } from 'wouter';
import PaymentSelectModal from '../../components/PaymentSelectModal';
import { useVaultStore } from '../../store/useVaultStore';
import { useLoadingToast } from '../../store/useLoadingToast';
import { useAuthStore } from '../../store/useAuthStore';
import { useLiveClaimCount } from '../../hooks/useLiveClaimCount';
import { audioManager } from '../../game/audio';
import { getCurrentDay, getFeaturedDay } from '../../utils/dayCalc';
import { loadCatalog } from '../../game/api';
import { payWithCrypto } from '../../services/coinbaseService';
import {
  getDropCard, hasClaimedToday, claimDailyCard, silentClaimGuestDailyCard,
  purchasePack, buyWithSparks, targetedPull, hasClaimedFreePackToday,
  createStripeCheckoutSession, redirectToStripeCheckout,
  type OwnedCard,
} from '../../services/vaultService';
import PrizeCounter, { type CounterTab } from './PrizeCounter';
import RecordShop from './record/RecordShop';
import GiftPanel from './GiftPanel';
import { usePackStock } from '../../hooks/usePackStock';
import { getGen1Day } from '../../lib/gen1';
import { isPackOnSale } from '../../utils/rarity';
import { getAdminConfig } from '../../utils/adminConfig';
import { type PitPack } from './clawPits';
import '../../styles/vaultShop.css';

const NO_CARDS: OwnedCard[] = [];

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
  // The menu links to each side, also while this page is open.
  const query = useSearch();
  useEffect(() => {
    const asked = new URLSearchParams(query).get('gen');
    if (asked === '0' || asked === '1') setGen(asked === '1' ? 1 : 0);
  }, [query]);
  const { minted, failed: stockFailed } = usePackStock();

  const [songId, setSongId] = useState<string | null>(null);
  const { count: claimedCount, optimisticIncrement } = useLiveClaimCount(today);

  useEffect(() => { hasClaimedFreePackToday().then(setFreeTaken); }, []);
  // Old 99¢ claw checkouts returned here; the claw has its own page now.
  useEffect(() => {
    const q = window.location.search;
    if (q.includes('claw_session=')) setLocation(`/bonus-claw${q}`);
  }, [setLocation]);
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

  const showSparks = useCallback(() => {
    setCounterTab('sparks');
    document.getElementById('prize-counter')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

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

  const pullCost = getAdminConfig().targetedPullCost ?? 275;
  /** Spend sparks on one exact Gen 0 song. */
  const pullSong = useCallback(async (day: number) => {
    if (!user) { useAuthStore.getState().setShowAuthModal(true); return; }
    if (tokenBalance < pullCost) {
      audioManager.playSfx('not_enough', 0.6);
      setToast(`You need ${pullCost - tokenBalance} more V⚡.`);
      showSparks();
      return;
    }
    setPaying(true);
    useLoadingToast.getState().show('Pulling your song…');
    try {
      const card = await targetedPull(day);
      if (!card) { setToast('That pull didn’t go through.'); return; }
      addToCollection([card]);
      audioManager.playSfx('targeted', 0.9);
      startReveal([card], {
        category: 'targeted', label: card.card.title, icon: '🎯', accent: '#ff4f1a', gradient: 'linear-gradient(145deg, #170705, #5a1704)',
        price: `${pullCost} V⚡`, cardCount: 1, revealType: 'cinematic', redirectPath: '/next-vault?gen=0',
      });
      setLocation('/vault/reveal');
    } finally {
      useLoadingToast.getState().hide();
      setPaying(false);
      loadVaultData(true);
    }
  }, [user, tokenBalance, pullCost, showSparks, addToCollection, startReveal, setLocation, loadVaultData]);

  return (
    <div className="flex-1 w-full">
      <RecordShop
        gen={gen} onGen={setGen} gen1Out={gen1Out} minted={minted} stockFailed={stockFailed} busy={paying || !!checkout}
        tokens={tokenBalance} collection={user ? collection : NO_CARDS} out={getCurrentDay()} today={today}
        dailyCard={dailyCard} hasClaimed={hasClaimed} claimedCount={claimedCount} songId={songId} onClaim={handleClaim}
        freeTaken={freeTaken} onBuy={buyAndOpen} onPull={pullSong} pullCost={pullCost} onSparks={showSparks} onMessage={setToast}
      />
      <div className="rec-more">
        <div className="claw-counter-wide"><GiftPanel onMessage={setToast} /></div>
        <div className="claw-counter-wide"><PrizeCounter today={getCurrentDay()} tab={counterTab} onTab={setCounterTab} /></div>
      </div>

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
