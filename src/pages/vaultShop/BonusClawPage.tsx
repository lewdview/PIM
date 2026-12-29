import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, useAnimationFrame, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { useLocation } from 'wouter';
import { ArrowLeft, Ticket } from 'lucide-react';
import { useVaultStore } from '../../store/useVaultStore';
import { useLoadingToast } from '../../store/useLoadingToast';
import { useAuthStore } from '../../store/useAuthStore';
import { audioManager } from '../../game/audio';
import {
  redirectToStripeCheckout,
  getClawCredits, redeemClawCode, createClawPullCheckout, verifyClawPullCheckout, clawPull,
  CLAW_PULL_PRICE,
  type OwnedCard,
} from '../../services/vaultService';
import ClawEvent, { type ClawWinResult } from './ClawEvent';
import ClawField from './claw/ClawField';
import { LilyClaw, PosterText } from './claw/ClawArt';
import { Vine, useWatchers } from './claw/ClawMotion';
import { INK, PULL_INKS, inkVars } from './claw/clawInks';
import { PackToken, MysteryPack, MYSTERY_ACCENTS } from './PackToken';
import GiftPanel from './GiftPanel';
import InvitePanel from './InvitePanel';
import { CLAW_CREDITS_EVENT } from '../../services/inviteService';
import { logAnalyticsEvent } from '../../services/telemetryService';
import { usePackStock } from '../../hooks/usePackStock';
import { packDay, toppersLeft } from '../../lib/packStock';
import { clawPrizePacks, clawPrizeWeight, rollClawPrize, type PitPack } from './clawPits';
import '../../styles/vaultShop.css';
import '../../styles/clawMachine.css';

const PENDING_KEY = 'pim_claw_pending_session';
const LAUNCH_TILTS = [-12, 7, -4, 10, -8, 3, -10, 6, -2, 9];
const CENTS = CLAW_PULL_PRICE.replace('$0.', '') + '¢';

/** /bonus-claw: the claw machine on its own floor. One pull = one full-screen claw event. */
export default function BonusClawPage() {
  const [, setLocation] = useLocation();
  const user = useAuthStore(s => s.user);
  const { startReveal, addToCollection, loadVaultData } = useVaultStore();

  const { minted } = usePackStock();
  const boxesLeft = minted && packDay() > 0 ? toppersLeft(minted).reduce((n, t) => n + t.left, 0) : 0;
  const packs = useMemo(() => clawPrizePacks('dark', boxesLeft), [boxesLeft]);
  // Prize list with the chance of each pack, biggest packs last.
  const odds = useMemo(() => {
    const total = packs.reduce((sum, p) => sum + clawPrizeWeight(p), 0);
    return packs
      .map(p => ({ pack: p, pct: (clawPrizeWeight(p) / total) * 100 }))
      .sort((a, b) => a.pack.cardCount - b.pack.cardCount || b.pct - a.pct);
  }, [packs]);
  const [credits, setCredits] = useState(0);
  const [code, setCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!user) { setCredits(0); return; }
    const refresh = () => { getClawCredits().then(setCredits); };
    refresh();
    window.addEventListener(CLAW_CREDITS_EVENT, refresh);
    return () => window.removeEventListener(CLAW_CREDITS_EVENT, refresh);
  }, [user]);

  // Arrived from the /claw landing page: pre-fill a handed-off bonus code and log the step.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const from = params.get('from');
    const handedCode = params.get('code');
    if (!from && !handedCode) return;
    if (handedCode) setCode(handedCode.trim());
    logAnalyticsEvent('claw_funnel_machine_view', { from: from || 'link', hasCode: !!handedCode });
    params.delete('from'); params.delete('code');
    const rest = params.toString();
    window.history.replaceState({}, '', `/bonus-claw${rest ? `?${rest}` : ''}`);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  // Back from a 99¢ checkout: credit the pull. The session id is kept until it verifies,
  // so a failed check retries on the next visit.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('claw_session');
    if (fromUrl) {
      try { localStorage.setItem(PENDING_KEY, fromUrl); } catch { /* storage blocked */ }
      window.history.replaceState({}, '', '/bonus-claw');
    }
    let sessionId = fromUrl;
    try { sessionId = sessionId || localStorage.getItem(PENDING_KEY); } catch { /* storage blocked */ }
    if (!sessionId || !user) return;
    (async () => {
      useLoadingToast.getState().show('Confirming your pull…');
      const res = await verifyClawPullCheckout(sessionId);
      useLoadingToast.getState().hide();
      if (res.success || /another account|Not a claw checkout/.test(res.error || '')) {
        try { localStorage.removeItem(PENDING_KEY); } catch { /* storage blocked */ }
      }
      if (res.success) {
        setCredits(res.credits ?? await getClawCredits());
        audioManager.playSfx('open_case', 0.6);
        setToast('Pull added. Hit PLAY!');
      } else {
        setToast(`Couldn’t confirm that payment yet. ${res.error || ''}`.trim());
      }
    })();
  }, [user]);

  const buyPull = useCallback(async () => {
    if (!user) { useAuthStore.getState().setShowAuthModal(true); return; }
    useLoadingToast.getState().show('Opening checkout…');
    const res = await createClawPullCheckout();
    useLoadingToast.getState().hide();
    if (res.success && res.checkoutUrl) await redirectToStripeCheckout(res.checkoutUrl);
    else setToast(`Checkout didn’t open. ${res.error || 'Try again.'}`);
  }, [user]);

  const play = useCallback(() => {
    if (!user) { useAuthStore.getState().setShowAuthModal(true); return; }
    if (credits <= 0) { buyPull(); return; }
    audioManager.playSfx('tap_nav', 0.3);
    setPlaying(true);
  }, [user, credits, buyPull]);

  const redeem = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    const c = code.trim();
    if (!c) return;
    if (!user) { useAuthStore.getState().setShowAuthModal(true); return; }
    setRedeeming(true);
    const res = await redeemClawCode(c);
    setRedeeming(false);
    if (res.success) {
      setCode('');
      setCredits(res.credits ?? credits + (res.pulls ?? 1));
      audioManager.playSfx('open_case', 0.6);
      setToast(`${res.pulls ?? 1} pull${res.pulls === 1 ? '' : 's'} added. Hit PLAY!`);
    } else {
      audioManager.playSfx('locked_out', 0.5);
      setToast(res.error || 'That code didn’t work.');
    }
  }, [code, user, credits]);

  const onWin = useCallback(async (): Promise<ClawWinResult> => {
    // The server owns the prize roll; this local pick is presentation-only.
    const guess = rollClawPrize(packs);
    const res = await clawPull();
    if (res.status === 'won') {
      setCredits(res.credits);
      const p = res.prize;
      const pack = (p && packs.find(k => k.category === p.category && k.size === p.size)) || guess;
      return { pack, cards: res.cards };
    }
    if (res.status === 'slipped') { setCredits(res.credits); return { error: 'It slipped at the last second!', pullUsed: true }; }
    if (res.status === 'no_credits') { setCredits(0); return { error: 'You’re out of pulls.', pullUsed: false }; }
    getClawCredits().then(setCredits);
    return { error: `The claw jammed. ${res.error}`, pullUsed: false };
  }, [packs]);

  const onOpen = useCallback((pack: PitPack, cards: OwnedCard[]) => {
    addToCollection(cards);
    loadVaultData();
    startReveal(cards, {
      category: pack.category, size: pack.size, label: pack.label, icon: '🕹️',
      accent: pack.accent, gradient: 'linear-gradient(145deg, #1a0716, #05010a)',
      price: 'BONUS CLAW', cardCount: cards.length, revealType: 'cinematic', redirectPath: '/bonus-claw',
    });
    setPlaying(false);
    setLocation('/vault/reveal');
  }, [addToCollection, loadVaultData, startReveal, setLocation]);

  const pulls = `${credits} pull${credits === 1 ? '' : 's'}`;
  const playNote = !user ? 'Sign in to play' : credits > 0 ? `${pulls} ready` : `${CENTS} a pull`;

  return (
    <div className="claw-page cm" style={{ ...inkVars(PULL_INKS[0]), ['--ink' as string]: INK }}>
      <section className="cm-poster">
        <PosterScene paused={playing} onPlay={play} />

        <div className="cm-top">
          <button type="button" className="cm-chip" onClick={() => setLocation('/next-vault')}>
            <ArrowLeft size={16} /> Shop
          </button>
          <span className="cm-chip cm-chip-pulls" aria-live="polite"><Ticket size={16} /> {pulls}</span>
        </div>

        <h1 className="cm-title"><PosterText phrase="bonusClaw" label="Bonus claw" dance /></h1>

        <div className="cm-floor">
          <button type="button" className="cm-play" onClick={play} aria-label={`Play. ${playNote}`}>
            <PosterText phrase="play" />
          </button>
          <p className="cm-play-note">{playNote}</p>
        </div>
      </section>

      <main className="cm-body">
        <section className="cm-get" aria-label="Get pulls">
          <button type="button" className="claw-ink-btn" onClick={buyPull}>Buy a pull for {CENTS}</button>
          <form className="cm-code" onSubmit={redeem}>
            <input
              value={code}
              onChange={e => setCode(e.target.value)}
              placeholder="Bonus code"
              aria-label="Bonus code for a claw pull"
              autoCapitalize="characters" autoComplete="off" spellCheck={false}
            />
            <button type="submit" disabled={redeeming || !code.trim()}>Redeem</button>
          </form>
        </section>

        <section aria-labelledby="cm-how-h">
          <h2 id="cm-how-h">How a pull works</h2>
          <ol className="cm-how">
            <li><b>1</b><p>The claw swings on its own. Tap to drop it.</p></li>
            <li><b>2</b><p>One pull is one drop, and every drop wins a pack.</p></li>
            <li><b>3</b><p>Your pack is sealed. Open it and see what’s inside.</p></li>
          </ol>
        </section>

        <section aria-labelledby="cm-prizes-h">
          <h2 id="cm-prizes-h">What’s in the machine</h2>
          <p className="cm-lede">Each win is one of these packs, at these odds.</p>
          <ul className="cm-prizes">
            {odds.map(({ pack, pct }) => (
              <li key={pack.id}>
                <span className="cm-prize-pack"><PackToken pack={pack} hidePrice /></span>
                <span className="cm-prize-odds">{pct >= 1 ? pct.toFixed(1) : pct.toFixed(2)}%</span>
              </li>
            ))}
          </ul>
        </section>

        <GiftPanel onMessage={setToast} />
        <InvitePanel onMessage={setToast} />
      </main>

      <AnimatePresence>
        {playing && <ClawEvent onWin={onWin} onOpen={onOpen} onClose={() => setPlaying(false)} />}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div className="claw-toast" role="status" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }}>
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The poster's moving picture: the lily idling on its vine over the heap, with the rings behind. */
function PosterScene({ paused, onPlay }: { paused: boolean; onPlay: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const lilyRef = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const x = useMotionValue(0);
  const tilt = useTransform(x, [-1, 1], [5, -5]);
  const shift = useTransform(x, v => v * 64);
  const [open, setOpen] = useState(true);

  useAnimationFrame(t => { if (!still && !paused) x.set(Math.sin(t / 1100)); });
  // The petals flex now and then, so it reads as something that grabs.
  useEffect(() => {
    if (still || paused) return;
    const id = setInterval(() => { setOpen(false); setTimeout(() => setOpen(true), 420); }, 3600);
    return () => clearInterval(id);
  }, [still, paused]);

  const center = useCallback(() => {
    const root = rootRef.current, lily = lilyRef.current;
    if (!root || !lily) return { x: 0, y: 0 };
    return { x: lily.offsetLeft + lily.offsetWidth / 2 + shift.get(), y: lily.offsetTop + lily.offsetHeight * 0.6 };
  }, [shift]);

  useWatchers(rootRef, center, 'page');
  const vineLength = useCallback(() => (lilyRef.current?.offsetTop ?? 0) + 10, []);

  return (
    <div ref={rootRef} className="cm-scene" onClick={onPlay} role="presentation">
      <ClawField inks={PULL_INKS[0]} center={center} paused={paused} />
      <motion.div className="cm-stem" style={{ x: shift }} aria-hidden><Vine x={shift} height={vineLength} lagRef={lilyRef} /></motion.div>
      <motion.div ref={lilyRef} className="cm-lily" style={{ x: shift, rotate: tilt }} aria-hidden>
        <LilyClaw open={open} width={150} />
      </motion.div>
      <div className="cm-heap" aria-hidden>
        {[0, 1, 2].map(row => (
          <div key={row} className={`cm-heap-row cm-heap-${row}`}>
            {Array.from({ length: 11 }, (_, i) => (
              <span key={i} style={{ rotate: `${LAUNCH_TILTS[(i + row * 3) % LAUNCH_TILTS.length]}deg`, translate: `0 ${(i * 7 + row * 5) % 4 * -5}px` }}>
                <MysteryPack accent={MYSTERY_ACCENTS[(i * 3 + row * 5) % MYSTERY_ACCENTS.length]} live={row > 0} seed={(i * 1.7 + row * 2.3) % 7} />
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
