import { songRouteId } from '../lib/gen1';
import { useEffect, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link, useLocation } from 'wouter';
import { Layers, Flame, Star, Zap, Monitor, Clock, Play, Gift, Shield, Sparkles, AlertTriangle, Image as ImageIcon, Terminal } from 'lucide-react';
import Card from '../components/Card';
import Gen0Shelf from '../components/Gen0Shelf';
import Quiet from '../components/Quiet';
import { Gen1WeeklySong, useWeeklyLeads } from '../components/Gen1WeeklySong';
import GenShopLinks from '../components/GenShopLinks';
import { gen1Number, isGen1Card } from '../lib/gen1';
import { useVaultStore, ownsDropForDay } from '../store/useVaultStore';
import { claimOnTheWay } from '../store/useCardGrab';
import { useLoadingToast } from '../store/useLoadingToast';
import { useAuthStore } from '../store/useAuthStore';
import {
  getDropCard, hasClaimedToday, claimDailyCard, silentClaimGuestDailyCard,
  getClaimedCountForDay,
  redeemBonusCode, fetchAllCards, findCardWithFallback,
  type OwnedCard, type VaultCard,
} from '../services/vaultService';
import { useLiveClaimCount } from '../hooks/useLiveClaimCount';
import { audioManager } from '../game/audio';
import { getCurrentDay, getFeaturedDay, getTimeUntilNextDay, formatDate } from '../utils/dayCalc';
import { RARITY_CONFIG, type Rarity } from '../utils/rarity';
import { loadCatalog } from '../game/api';
import MainBrandLogo from '../components/MainBrandLogo';
import TitleSpacer from '../components/TitleSpacer';
import TokenBundleShelf from '../components/TokenBundleShelf';
import AudiusHomeCta from '../components/audius/AudiusHomeCta';
import ClawHomeCta from '../components/home/ClawHomeCta';

// ===== BRUTALIST TICKER =====
const TICKER_TEXT = 'PIM : TH3V4ULT — 365 DAYS OF RETENTION — COLLECT. SELL. EARN. — DAILY LEVEL UNLOCKS — V⚡ TOKENS — MYTHIC ROLLS — LIVE PLAY — ';

function BrutalistTicker() {
  return (
    <div
      className="w-full overflow-hidden relative"
      style={{
        background: 'linear-gradient(180deg, #ffcb38 0%, #ffb800 100%)',
        height: '36px',
        borderTop: '1px solid rgba(255, 255, 255, 0.45)',
        borderBottom: '3px solid #050308',
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.45)',
      }}
    >
      <div
        className="absolute inset-0 flex items-center whitespace-nowrap"
        style={{ animation: 'ticker-scroll 22s linear infinite' }}
      >
        {[0, 1].map(i => (
          <span
            key={i}
            className="inline-block pr-8"
            style={{
              fontFamily: '"Impact", "Arial Black", sans-serif',
              fontSize: '14px',
              fontWeight: 900,
              letterSpacing: '0.09em',
              textTransform: 'uppercase',
              color: '#09060e',
            }}
          >
            {TICKER_TEXT}
          </span>
        ))}
      </div>
    </div>
  );
}

// ===== SECTION LABEL =====
function SectionLabel({ label, accent = '#ff3800' }: { label: string; accent?: string }) {
  return <TitleSpacer label={label} accent={accent} />;
}

// ===== STAT STICKER =====
function StatSticker({ icon: Icon, label, value, color, rot }: {
  icon: React.ElementType; label: string; value: string | number; color: string; rot: number;
}) {
  return (
    <div
      className="sticker-gun-tag sticker-slits hover:scale-105 transition-transform cursor-default"
      style={{
        transform: `rotate(${rot}deg)`,
        padding: '11px 18px',
        '--slit-color': `${color}40`,
        minWidth: '155px',
        borderTop: `3px solid ${color}`,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.65), 5px 5px 0 #050308, 0 8px 18px rgba(0,0,0,0.4)`,
      } as any}
    >
      <div className="flex flex-col items-center gap-0.5">
        <span className="text-[7.5px] font-black tracking-widest opacity-55 mb-0.5 flex items-center gap-1 uppercase">
          <Icon size={10} /> {label}
        </span>
        <span
          className="font-black italic tracking-tighter leading-none tabular-nums"
          style={{
            fontFamily: '"Impact", "Arial Black", sans-serif',
            fontSize: '28px',
            transform: 'scaleY(1.2)',
            transformOrigin: 'center',
          }}
        >
          {value}
        </span>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const [, setLocation] = useLocation();
  const {
    dailyCard, hasClaimed, tokenBalance, loadVaultData, setDailyCard, setHasClaimed,
    setCollection, startReveal, addToCollection, collection, echoPrestigeScore
  } = useVaultStore();
  const user = useAuthStore(s => s.user);
  const today = getCurrentDay();        // newest day that's out
  const featured = getFeaturedDay();    // today's free card and song
  const weeklyLeads = useWeeklyLeads(); // this week's new song goes first until it's claimed
  const bSide = weeklyLeads && gen1Number(featured)?.side === 'b';

  const [isClaimingAnimation, setIsClaimingAnimation] = useState(false);


  // Bonus Code States
  const [bonusCode, setBonusCode] = useState('');
  const [codeState, setCodeState] = useState<'idle' | 'redeeming' | 'success' | 'error'>('idle');
  const [codeError, setCodeError] = useState('');
  const [ageGateCode, setAgeGateCode] = useState<string | null>(null);
  const [rewardClaimed, setRewardClaimed] = useState<{
    type?: string;
    rewardType?: string;
    value?: string;
    rewardValue?: string;
    card?: any;
    tokens?: number;
    skinUnlocked?: string;
    details?: any;
  } | null>(null);






  const handleBonusRedeem = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bonusCode.trim()) return;

    setCodeState('redeeming');
    setCodeError('');
    setRewardClaimed(null);
    useLoadingToast.getState().show('Checking code…');

    try {
      const res = await redeemBonusCode(bonusCode);
      useLoadingToast.getState().hide();

      if (res.success && res.rewardType && res.rewardValue) {
        if (res.rewardType === 'age_gate_required') {
          setAgeGateCode(res.rewardValue);
          setBonusCode('');
          return;
        }
        // --- 1. Handle Cinematic Card/Pack Reveals ---
        if (res.rewardType === 'pack' && res.result?.cards) {
          const pool = await fetchAllCards();
          const mappedCards = res.result.cards.map((c: any) => {
            const parent = findCardWithFallback(pool, c.card_id, c.rarity);
            return {
              id: c.id || crypto.randomUUID(),
              cardId: parent.id,
              card: { ...parent, rarity: c.rarity },
              source: c.source || 'promo_code',
              claimedAt: c.claimed_at,
              edition: c.edition,
              maxSupply: c.max_supply,
              isEcho: c.is_echo,
              echoGeneration: c.echo_generation,
              echoSourceDay: c.echo_source_day,
              shards: c.shards ?? undefined,
              proof: c.proof,
              ultraReward: c.ultra_reward,
              blockchainStatus: c.blockchain_status,
              fingerprint: c.fingerprint
            };
          });
          if (mappedCards.length > 0) {
            addToCollection(mappedCards);
            audioManager.playSfx('open_chest', 0.9);
            startReveal(mappedCards, {
              category: 'promo_code',
              label: 'Promo Pack',
              icon: '🎁',
              accent: '#ffd700',
              gradient: 'linear-gradient(145deg, #1a1200, #0c0800)',
              price: 'PROMO',
              cardCount: mappedCards.length,
              revealType: 'cinematic',
              redirectPath: '/vault'
            });
            await loadVaultData();
            setLocation('/vault/reveal');
            return;
          }
        }

        if (res.rewardType === 'card' && res.result?.card) {
          const pool = await fetchAllCards();
          const c = res.result.card;
          const parent = findCardWithFallback(pool, c.card_id, c.rarity);
          const mappedCard = {
            id: c.id || crypto.randomUUID(),
            cardId: parent.id,
            card: { ...parent, rarity: c.rarity },
            source: c.source || 'promo_code',
            claimedAt: c.claimed_at,
            edition: c.edition,
            maxSupply: c.max_supply,
            isEcho: c.is_echo,
            echoGeneration: c.echo_generation,
            echoSourceDay: c.echo_source_day,
            shards: c.shards ?? undefined,
            proof: c.proof,
            ultraReward: c.ultra_reward,
            blockchainStatus: c.blockchain_status,
            fingerprint: c.fingerprint
          };
          addToCollection([mappedCard]);
          audioManager.playSfx('open_chest', 0.9);
          startReveal([mappedCard], {
            category: 'promo_code',
            label: 'Promo Card',
            icon: '⭐',
            accent: '#ffd700',
            gradient: 'linear-gradient(145deg, #1a1200, #0c0800)',
            price: 'PROMO',
            cardCount: 1,
            revealType: 'cinematic',
            redirectPath: '/vault'
          });
          await loadVaultData();
          setLocation('/vault/reveal');
          return;
        }

        // --- 2. Handle Non-Card/Pack static displays (Tokens/Skins) ---
        let details: any = {};
        audioManager.playSfx('song_completion', 0.85);

        if (res.rewardType === 'tokens') {
          details.tokensGranted = parseInt(res.rewardValue, 10);
        } else if (res.rewardType === 'background_skin') {
          details.skinUnlocked = res.rewardValue;
        }

        setRewardClaimed({
          type: res.rewardType,
          value: res.rewardValue,
          details
        });
        setCodeState('success');
        setBonusCode('');

        // Refresh store balances & inventory
        await loadVaultData();
      } else {
        audioManager.playSfx('error', 0.6);
        setCodeError(res.error || 'Invalid or expired code.');
        setCodeState('error');
      }
    } catch (err: any) {
      useLoadingToast.getState().hide();
      audioManager.playSfx('error', 0.6);
      setCodeError(err.message || 'Couldn\'t check that code. Try again.');
      setCodeState('error');
    }
  }, [bonusCode, addToCollection, startReveal, setLocation, loadVaultData]);

  const [songId, setSongId] = useState<string | null>(null);
  const { count: realClaimedCount, optimisticIncrement: incrementClaimedCount } = useLiveClaimCount(featured);
  const [countdown, setCountdown] = useState(getTimeUntilNextDay());

  // 3D Card Tilt State
  const [mousePos, setMousePos] = useState({ x: 0.5, y: 0.5 });
  const [isHovering, setIsHovering] = useState(false);
  const [isFaceDown, setIsFaceDown] = useState(false);


  // Mouse tilt helper
  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setMousePos({
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    });
  }, []);

  const flipRotation = isFaceDown ? 180 : 0;
  const rotateX = isHovering ? (mousePos.y - 0.5) * -20 : 0;
  const rotateY = (isHovering ? (mousePos.x - 0.5) * 20 : 0) + flipRotation;

  // Countdown clock loop
  useEffect(() => {
    const interval = setInterval(() => setCountdown(getTimeUntilNextDay()), 1000);
    return () => clearInterval(interval);
  }, []);

  // Fetch daily card and match it with game level
  useEffect(() => {
    async function load() {
      const card = await getDropCard(featured);
      setDailyCard(card);
      const claimedStr = await hasClaimedToday(featured);
      setHasClaimed(claimedStr);
      await loadVaultData();

      // Match song catalog
      try {
        const catalog = await loadCatalog();
        const matched = catalog.find(s => s.day === featured) || 
                        catalog.find(s => s.id === card?.id) || 
                        catalog.find(s => s.day === (featured % (catalog.length || 1))) ||
                        catalog[catalog.length - 1];
        if (matched) {
          setSongId(matched.id);
        }
      } catch (err) {
        console.error('Failed to load catalog for song matching:', err);
      }
    }
    load();
  }, [featured, setDailyCard, setHasClaimed, loadVaultData]);

  // Claim action: Claim daily drop -> cinematic reveal -> gameplay levels
  const handleClaim = useCallback(async () => {
    if (hasClaimed) return;

    useLoadingToast.getState().show('Claiming today\'s drop…');
    try {
      let owned: OwnedCard | null = null;
      if (user) {
        owned = await claimDailyCard(featured);
      } else {
        // Guest mode claim: increments global_supply on server and assigns genuine edition
        owned = await silentClaimGuestDailyCard(featured);
      }

      useLoadingToast.getState().hide();
      if (owned) {
        setIsClaimingAnimation(true);
        addToCollection([owned]);
        setHasClaimed(true);
        incrementClaimedCount();
        audioManager.playSfx('open_chest', 0.9);

        startReveal([owned], {
          category: 'daily_claim',
          label: 'Daily Drop',
          icon: '⭐',
          accent: '#ffd700',
          gradient: 'linear-gradient(145deg, #1a1200, #0c0800)',
          price: 'FREE',
          cardCount: 1,
          revealType: 'cinematic',
          redirectPath: `/play/${songRouteId(owned.cardId)}`,
        });
        setTimeout(() => {
          setIsClaimingAnimation(false);
          setLocation('/vault/reveal');
        }, 800);
      } else {
        alert("Couldn't claim today's drop. It may already be claimed on this account.");
      }
    } catch (err: any) {
      useLoadingToast.getState().hide();
      console.error('Claim daily card threw error:', err);
      alert(`Couldn't claim today's drop: ${err?.message || err}`);
    }
  }, [featured, hasClaimed, setHasClaimed, addToCollection, startReveal, setLocation, user, incrementClaimedCount]);

  // Direct play launcher (claim-first: today's free card is claimed silently before entering play)
  const handlePlayNow = useCallback(async () => {
    if (songId) {
      if (!ownsDropForDay(collection, featured)) {
        try {
          await claimOnTheWay(featured);
        } catch (err) {
          console.error("[LandingPage] Claim-first failed:", err);
        }
      }
      setLocation(`/play/${songId}`);
    } else {
      setLocation('/arcade');
    }
  }, [songId, setLocation, collection, featured]);



  // Derived stats
  const uniqueCards = new Set(collection.map(c => c.cardId)).size;
  const totalScore = collection.reduce((sum, c) => sum + (RARITY_CONFIG[c.card.rarity]?.points || 1), 0);
  const proofs = collection.filter(c => c.proof).length;

  return (
    <div
      className="flex-1 w-full relative bg-[#050402]"
      style={{
        minHeight: '100dvh',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        paddingBottom: 'calc(var(--fc-safe-area-bottom, 0px) + env(safe-area-inset-bottom, 0px) + 6.5rem)',
      }}
    >
      {/* SCANLINES & CYBERPUNK STATIC EFFECTS */}
      <div className="scanlines absolute inset-0 opacity-10 pointer-events-none z-10" />
      
      {/* Background ambient neon glows */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <div className="absolute top-[10%] left-[10%] w-[500px] h-[500px] rounded-full blur-[160px] opacity-10"
          style={{ background: 'radial-gradient(circle, #ff3800, transparent 70%)' }} />
        <div className="absolute bottom-[20%] right-[5%] w-[600px] h-[600px] rounded-full blur-[180px] opacity-[0.08]"
          style={{ background: 'radial-gradient(circle, #ffb800, transparent 70%)' }} />
      </div>

      {/* ===== TICKER ===== */}
      <BrutalistTicker />

      {/* ===== HERO ONBOARDING HEADER ===== */}
      <section className="relative z-10 pt-14 pb-6 px-4 text-center flex flex-col items-center">
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="inline-flex items-center gap-2.5"
          style={{
            background: '#fff',
            border: '3px solid #050308',
            color: '#050308',
            padding: '7px 16px',
            marginBottom: '28px',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.9), 5px 5px 0 #050308, 0 0 28px rgba(255,56,0,0.4)',
            transform: 'rotate(-2.5deg)',
          } as any}
        >
          <span className="hw-led" data-color="vermilion" />
          <span className="text-[11px] font-black tracking-[0.22em] uppercase font-mono">
            PIM : th3v4ult // NEURAL GATEWAY
          </span>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.92, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: 0.1 }}
          className="relative flex flex-col items-center justify-center my-4 select-none w-full"
        >
          <Quiet name="LOGO" fallback={<img src="/data/logos/card_back_logo.png" alt="" width={320} height={206} />}><MainBrandLogo size="hero" priority={true} interactive={true} /></Quiet>
          <h1 className="sr-only">PIM : th3v4ult</h1>
        </motion.div>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.85 }}
          transition={{ duration: 0.6, delay: 0.2 }}
          className="hw-well px-5 py-2.5 font-mono text-[10.5px] sm:text-xs tracking-[0.26em] uppercase max-w-2xl text-center text-[#faf0d8] mb-6 leading-relaxed"
        >
          AN EXPERIMENTAL PLAYABLE MUSIC PLATFORM BY <span className="text-[#ffb800] font-black">TH3SCR1B3</span> · MUSIC UNLOCKS GAMEPLAY · GAMEPLAY UNLOCKS CARDS
        </motion.p>
      </section>

      {/* ===== THIS WEEK'S NEW SONG, UNTIL IT'S CLAIMED ===== */}
      {weeklyLeads && <section className="relative z-10 px-4 md:px-8 pt-2 pb-14"><Quiet name="WEEKLY_SONG"><Gen1WeeklySong /></Quiet></section>}

      {/* ===== HERO ONBOARDING DASHBOARD ===== */}
      <section className="relative z-10 px-4 md:px-8 py-4 max-w-6xl mx-auto mb-12">
        <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_1fr] gap-12 items-center">
          
          {/* LEFT: Giant Floating 3D Card and Main Button */}
          <div className="flex flex-col items-center justify-center">
            <SectionLabel label={bSide ? 'The B-side' : "Today's Drop"} accent="var(--color-neon-gold)" />
            
            {dailyCard ? (
              <div
                className="relative flex flex-col items-center justify-center w-full"
                style={{ perspective: '1200px' }}
                onMouseMove={handleMouseMove}
                onMouseEnter={() => setIsHovering(true)}
                onMouseLeave={() => { setIsHovering(false); setMousePos({ x: 0.5, y: 0.5 }); }}
              >
                {/* 3D Rotating Wrapper */}
                <motion.div
                  onClick={() => setIsFaceDown(!isFaceDown)}
                  animate={isHovering ? {
                    rotateX,
                    rotateY,
                    y: -12,
                  } : {
                    rotateX: 0,
                    rotateY: isFaceDown ? 180 : [0, 4, 0, -4, 0],
                    y: [-6, 6, -6],
                  }}
                  transition={isHovering ? {
                    duration: 0.15,
                    ease: 'easeOut',
                  } : {
                    rotateY: { duration: 8, repeat: Infinity, ease: 'easeInOut' },
                    y: { duration: 4, repeat: Infinity, ease: 'easeInOut' },
                  }}
                  style={{
                    transformStyle: 'preserve-3d',
                    width: 'min(330px, 80vw)',
                    aspectRatio: isGen1Card(dailyCard) ? '5 / 7' : '3 / 4',
                    cursor: 'pointer',
                  }}
                  className="relative z-20"
                >
                  {/* Glowing outer halo */}
                  <div className="absolute inset-[-12px] rounded-2xl filter blur-xl opacity-25 group-hover:opacity-35 transition-all duration-300"
                    style={{ background: `radial-gradient(circle, ${RARITY_CONFIG[dailyCard.rarity]?.color || '#ff9900'} 0%, transparent 70%)` }} />

                  {/* Card Shadow */}
                  <div className="absolute -bottom-8 left-1/2 -translate-x-1/2 w-4/5 h-8 rounded-full blur-2xl opacity-45"
                    style={{ background: `${RARITY_CONFIG[dailyCard.rarity]?.color || '#ff9900'}40` }} />
                  
                  {/* actual Card element */}
                  <div className="relative w-full h-full rounded-2xl overflow-hidden" style={isGen1Card(dailyCard) ? undefined : {
                    border: `2px solid rgba(255,215,0,0.42)`,
                    boxShadow: `
                      inset 0 1px 0 rgba(255,255,255,0.3),
                      0 8px 0 #050308,
                      0 28px 54px rgba(0,0,0,0.65),
                      0 0 34px ${RARITY_CONFIG[dailyCard.rarity]?.color || '#ff9900'}20
                    `,
                  }}>
                    <Quiet name="DAILY_CARD" fallback={<img src={dailyCard.coverUrl} alt={dailyCard.title} className="w-full h-full object-cover" />}><Card
                      card={isGen1Card(dailyCard) ? { ...dailyCard, rarity: 'uncommon', claimedCount: realClaimedCount } : { ...dailyCard, claimedCount: realClaimedCount }}
                      interactive={false}
                      showAudio
                      isDailyOrigin={false}
                      onInfo={() => setLocation(`/day/${dailyCard.day}`)}
                    /></Quiet>
                  </div>
                </motion.div>

                {/* Countdown & Action Buttons */}
                <div className="mt-8 flex flex-col items-center gap-3.5 w-full max-w-[340px] z-30">
                  
                  {/* Digital Countdown Hardware Dock */}
                  <div className="hw-panel w-full p-3" data-accent="gold">
                    <div className="hw-well flex justify-between items-center px-3.5 py-2">
                      <span className="text-[9.5px] font-mono font-bold tracking-[0.16em] text-white/60 uppercase flex items-center gap-2">
                        <span className="hw-led" data-color="gold" />
                        <Clock size={12} className="text-[#ffb800]" /> NEXT RESET
                      </span>
                      <span className="text-xl font-black tracking-wider text-[#ffb800] font-mono tabular-nums" style={{ textShadow: '0 0 12px rgba(255,184,0,0.35)' }}>
                        {String(countdown.hours).padStart(2, '0')}:{String(countdown.minutes).padStart(2, '0')}:{String(countdown.seconds).padStart(2, '0')}
                      </span>
                    </div>
                  </div>

                  {/* Main Funnel CTA */}
                  {!hasClaimed ? (
                    <button
                      type="button"
                      onClick={handleClaim}
                      className="btn-3d w-full justify-center font-mono tracking-[0.14em] uppercase"
                      data-tone="gold"
                      data-size="lg"
                    >
                      <Gift size={19} />
                      <span>CLAIM CARD & LAUNCH LEVEL</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePlayNow}
                      className="btn-3d w-full justify-center font-mono tracking-[0.18em] uppercase"
                      data-tone="cyan"
                      data-size="lg"
                    >
                      <Play size={19} fill="currentColor" />
                      <span>PLAY LEVEL NOW</span>
                    </button>
                  )}
                  
                  {/* Claim count */}
                  <div className="hw-badge">
                    <span className="hw-led" data-color="acid" />
                    <span>{isGen1Card(dailyCard) ? 'Free Gen 1 card, one a day' : `${realClaimedCount}/100 CLAIMED TODAY · MYTHIC CHANCE ACTIVE`}</span>
                  </div>
                </div>

              </div>
            ) : (
              <div className="hw-panel w-[330px] aspect-[3/4] flex flex-col items-center justify-center rounded-2xl relative" data-accent="vermilion">
                <div className="w-8 h-8 border-2 border-white/10 rounded-full animate-spin mb-4" style={{ borderTopColor: '#ff3800' }} />
                <span className="font-mono text-[9.5px] font-bold uppercase tracking-widest text-[#ff3800]">Loading today's drop…</span>
              </div>
            )}
          </div>

          {/* RIGHT: Stats stickers and balance dashboard */}
          <div className="space-y-6 lg:pl-6">
            
            {/* Stats stickers cluster */}
            <div>
              <SectionLabel label="Your Collection coordinates" accent="var(--color-neon-cyan)" />
              <div className="flex flex-wrap gap-4">
                <StatSticker icon={Layers} label="Total Cards" value={collection.length} color="var(--color-neon-cyan)" rot={-2} />
                <StatSticker icon={Flame} label="Unique Drops" value={`${uniqueCards}/365`} color="var(--color-rarity-uncommon)" rot={1.5} />
                <StatSticker icon={Zap} label="Prestige Score" value={echoPrestigeScore} color="var(--color-neon-gold)" rot={-1} />
                {proofs > 0 && (
                  <StatSticker icon={Star} label="Proofs" value={proofs} color="var(--color-neon-purple)" rot={2.5} />
                )}
              </div>
            </div>

            {/* Token Balance Hardware Module */}
            <div>
              <SectionLabel label="Token Balance" accent="#ff9900" />
              <div className="hw-panel p-5 relative overflow-hidden" data-accent="gold">
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div className="hw-well flex items-center gap-4 px-5 py-3.5">
                    <Zap size={24} className="animate-pulse shrink-0" style={{ color: '#ffb800' }} />
                    <div>
                      <div className="text-[9px] font-mono font-bold uppercase text-white/50 tracking-[0.2em]">V⚡ SPARKS</div>
                      <div
                        className="font-black leading-none mt-1 tabular-nums"
                        style={{ fontFamily: '"Impact", "Arial Black", sans-serif', fontSize: '36px', color: '#ffb800', letterSpacing: '-1px', textShadow: '0 0 18px rgba(255,184,0,0.35)' }}
                      >
                        {tokenBalance.toLocaleString()}
                      </div>
                    </div>
                    <div className="text-xs font-mono text-[#ffb800]/60 ml-2 font-black">V⚡</div>
                  </div>
                  <Link to="/vault/forge" className="btn-3d font-mono text-xs uppercase" data-tone="quiet" data-size="sm">
                    Open Forge →
                  </Link>
                </div>
                <p className="text-[10px] font-mono text-white/50 mt-3 uppercase tracking-wider">
                  Burn duplicates for V⚡ sparks. Spend them on packs.
                </p>
              </div>
            </div>

            {/* Day counter / archive progress */}
            <div className="hw-panel p-5" data-accent="cyan">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[9.5px] font-mono font-bold uppercase tracking-[0.2em] text-white/55 flex items-center gap-2">
                  <span className="hw-led" data-color="cyan" />
                  ARCHIVE PROGRESS PARAMETERS
                </span>
                <span className="hw-badge">{Math.round((today / 365) * 100)}% COMPLETE</span>
              </div>
              <div className="hw-well p-3.5">
                <div className="flex items-baseline justify-between">
                  <div className="text-2xl font-black tabular-nums" style={{ fontFamily: '"Impact", "Arial Black", sans-serif' }}>
                    Day {today} <span className="opacity-45 text-base">/ 365</span>
                  </div>
                  <span className="font-mono text-[10px] text-[#00E5FF] font-bold uppercase">{formatDate(today)}</span>
                </div>
                <div className="mt-3 h-2.5 w-full bg-black/70 border border-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${(today / 365) * 100}%`,
                      background: 'linear-gradient(90deg, #ff3800, #ffb800, #00E5FF)',
                      boxShadow: '0 0 12px rgba(255, 184, 0, 0.5)',
                    }}
                  />
                </div>
              </div>
            </div>

          </div>
        </div>
      </section>

      {/* ===== TWO MAIN CTAs: th3scr1b3 × AUDIUS WEEKLY TOP 5 + BONUS CLAW ===== */}
      <div className="home-cta-pair">
        <Quiet name="AUDIUS"><AudiusHomeCta /></Quiet>
        <Quiet name="CLAW"><ClawHomeCta /></Quiet>
      </div>

      {/* Hard divider */}
      <div className="h-px mx-4 md:mx-8 bg-white/10" />

      {/* ===== GEN 1 ===== */}
      <section className="px-4 md:px-8 pt-12 grid gap-5">{!weeklyLeads && <Quiet name="WEEKLY_SONG"><Gen1WeeklySong /></Quiet>}<GenShopLinks /></section>

      <Quiet name="GEN0_SHELF"><Gen0Shelf /></Quiet>

      {user && (
        <>
          {/* ===== V⚡ DECRYPTION CONSOLE ===== */}
          <section className="py-12 px-4 md:px-8">
            <SectionLabel label="Decryption Deck" accent="var(--color-neon-gold)" />
            <div className="hw-panel p-6 sm:p-7 relative overflow-hidden" data-accent="gold">
              <div className="scanlines absolute inset-0 opacity-10" />
              <div className="relative z-10">
                <div className="flex items-center justify-between flex-wrap gap-4 mb-5">
                  <div>
                    <h2 style={{
                      fontFamily: '"Impact", "Arial Black", sans-serif',
                      fontSize: '28px', textTransform: 'uppercase',
                      letterSpacing: '-0.02em', margin: 0,
                      color: 'var(--color-neon-gold)',
                      textShadow: '0 0 10px rgba(255,215,0,0.3)'
                    }}>
                      Promo Codes
                    </h2>
                    <p className="text-[9.5px] font-mono uppercase tracking-[0.2em] text-white/55 mt-1">
                      Redeem a code for skins and bonus sparks
                    </p>
                  </div>
                  <span className="hw-badge"><span className="hw-led" data-color="gold" /> CIPHER READY</span>
                </div>

                <form onSubmit={handleBonusRedeem} className="space-y-4">
                  <div className="flex flex-col sm:flex-row gap-3">
                    <input
                      type="text"
                      value={bonusCode}
                      onChange={e => setBonusCode(e.target.value)}
                      placeholder="e.g. BETA2026"
                      disabled={codeState === 'redeeming'}
                      className="hw-well flex-1 text-white font-mono text-sm px-4 py-3.5 focus:border-amber-400 outline-none uppercase tracking-wider"
                    />
                    <button
                      type="submit"
                      disabled={codeState === 'redeeming' || !bonusCode.trim()}
                      className="btn-3d font-mono text-xs tracking-[0.16em] uppercase px-7"
                      data-tone="gold"
                    >
                      {codeState === 'redeeming' ? 'DECRYPTING...' : 'REDEEM CODE'}
                    </button>
                  </div>

                  {/* Error Message */}
                  {codeState === 'error' && (
                    <div className="flex items-center gap-2 text-xs font-mono text-[#ff3800] bg-[#ff3800]/10 border border-[#ff3800]/30 p-3 rounded-lg">
                      <AlertTriangle size={14} className="shrink-0" />
                      <span>{codeError}</span>
                    </div>
                  )}
                </form>

                {/* Success Reward Splash */}
                <AnimatePresence>
                  {codeState === 'success' && rewardClaimed && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      className="mt-6 hw-well border border-[#39FF14]/40 p-5 space-y-4 text-center"
                    >
                      <div className="flex items-center justify-center gap-1.5 text-xs font-mono font-bold text-[#39FF14] tracking-widest uppercase">
                        <Sparkles size={13} />
                        <span>Reward unlocked</span>
                      </div>

                      {/* Tokens display */}
                      {rewardClaimed.type === 'tokens' && (
                        <div className="py-2 flex flex-col items-center">
                          <Zap size={36} className="text-[#ffb800] animate-bounce" />
                          <div className="text-3xl font-black font-mono text-[#ffb800] mt-2">
                            +{rewardClaimed.details?.tokensGranted?.toLocaleString()}
                          </div>
                          <div className="text-[9px] font-mono text-white/50 tracking-wider mt-1 uppercase">V⚡ SPARKS ADDED</div>
                        </div>
                      )}

                      {/* Skin display */}
                      {rewardClaimed.type === 'background_skin' && (
                        <div className="py-2 flex flex-col items-center">
                          <ImageIcon size={36} className="text-[#39FF14] animate-pulse" />
                          <div className="text-xl font-bold font-mono text-[#39FF14] mt-2 uppercase">
                            {rewardClaimed.value}
                          </div>
                          <div className="text-[9px] font-mono text-white/50 tracking-wider mt-1 uppercase">SKIN UNLOCKED</div>
                        </div>
                      )}

                      {/* Cheat code display */}
                      {rewardClaimed.type === 'cheat_code' && (
                        <div className="py-2 flex flex-col items-center">
                          <Terminal size={36} className="text-[#39FF14] animate-pulse" />
                          <div className="text-xl font-bold font-mono text-white mt-2 uppercase tracking-wider">
                            {rewardClaimed.value}
                          </div>
                          <div className="text-[9px] font-mono text-[#39FF14] tracking-wider mt-1 uppercase">ACCESS DECRYPTED</div>
                          <div className="text-[10px] font-mono text-zinc-400 mt-2 max-w-[240px] leading-relaxed uppercase">
                            {rewardClaimed.value === 'iddqd' 
                              ? "LYRIC AND BPM CHART MODES UNLOCKED." 
                              : "MISS SYSTEM SETTINGS UNLOCKED."}
                          </div>
                        </div>
                      )}

                      {/* Age Verification display */}
                      {rewardClaimed.type === 'age_verification' && (
                        <div className="py-2 flex flex-col items-center">
                          <span className="text-[32px] animate-pulse">🔞</span>
                          <div className="text-xl font-bold font-mono text-white mt-2 uppercase tracking-wider">
                            {rewardClaimed.value}
                          </div>
                          <div className="text-[9px] font-mono text-red-500 tracking-wider mt-1 uppercase">CONTENT UNLOCKED</div>
                          <div className="text-[10px] font-mono text-zinc-400 mt-2 max-w-[240px] leading-relaxed uppercase">
                            {rewardClaimed.details?.skinUnlocked}
                          </div>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </section>

          <div className="h-px mx-4 md:mx-8 bg-white/10" />
        </>
      )}

      {/* ===== THE FORGE CTA ===== */}
      <section className="py-12 px-4 md:px-8">
        <SectionLabel label="The Forge" accent="#ff3800" />
        <motion.div
          whileHover={{ scale: 1.008 }}
          onClick={() => setLocation('/vault/forge')}
          className="hw-panel relative overflow-hidden cursor-pointer p-7 sm:p-9"
          data-accent="vermilion"
        >
          <div className="scanlines absolute inset-0 opacity-10" />
          <div className="relative z-10 flex items-center justify-between flex-wrap gap-6">
            <div>
              <div className="hw-badge mb-2">
                <span className="hw-led" data-color="vermilion" />
                <span>BURN · FUSE · UPGRADE</span>
              </div>
              <h2 style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '36px', textTransform: 'uppercase',
                letterSpacing: '-0.02em', margin: 0,
                background: 'linear-gradient(135deg, #ff3800, #ffb800)',
                WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
              }}>
                The Forge
              </h2>
              <p className="text-[10.5px] font-mono uppercase tracking-[0.22em] text-white/60 mt-1.5">
                Burn cards for V⚡ sparks. Echoes return to the pack pool.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="hw-well px-4 py-2.5 flex items-center gap-2 font-mono text-xs font-black text-[#ffb800]">
                <Zap size={14} fill="currentColor" /> {tokenBalance.toLocaleString()} V⚡
              </div>
              <span className="btn-3d font-mono text-xs uppercase" data-tone="vermilion">
                ENTER FORGE →
              </span>
            </div>
          </div>
        </motion.div>
      </section>

      {/* ===== GEN 0 BANNER ===== */}
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.4 }}
        className="px-4 md:px-8 py-10 mb-8"
      >
        <div
          className="hw-panel p-9 sm:p-11 overflow-hidden text-center relative"
          data-accent="gold"
        >
          <div className="scanlines absolute inset-0 opacity-15" />
          <div className="relative z-10 space-y-3.5 flex flex-col items-center">
            <div className="hw-badge">
              <span className="hw-led" data-color="gold" />
              <span>EARLY ACCESS PROTOCOL · IMMUTABLE MINT</span>
            </div>
            <h3 className="text-5xl sm:text-6xl brutalist-xl" style={{ '--neon-accent': 'var(--color-neon-gold)' } as any}>
              Generation Zero
            </h3>
            <p className="hw-well px-5 py-3 text-[10.5px] font-mono uppercase tracking-[0.22em] text-white/75 leading-relaxed max-w-md mx-auto">
              First 100 collectors only.<br />
              <span style={{ color: 'var(--color-neon-gold)', fontWeight: 900 }}>Gen 0 cards are never reissued.</span>
            </p>
          </div>
        </div>
      </motion.section>

      {/* Claim animation overlay */}
      {isClaimingAnimation && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 z-55 flex items-center justify-center bg-black/90"
        >
          <div className="text-center space-y-4">
            <div className="text-6xl animate-bounce">🎉</div>
            <p className="text-3xl brutalist-title" style={{ '--neon-accent': 'var(--color-neon-gold)' } as any}>
              CARD CLAIMED
            </p>
            <p className="text-sm font-mono text-white/50 tracking-wider">OPENING YOUR CARD…</p>
          </div>
        </motion.div>
      )}

      {/* ===== RETENTION FOOTER BRANDING ===== */}
      <footer className="relative z-10 py-16 border-t border-white/5 bg-[#050402] text-center">
        <div className="max-w-6xl mx-auto px-4 md:px-8 space-y-4">
          <div className="flex justify-center items-center gap-2 text-white/30 text-[10px] font-mono tracking-widest uppercase">
            <Shield size={11} /> Cryptographic Sandbox protocol v1.2.9
          </div>
          <p className="text-[9px] font-mono text-white/40 uppercase max-w-lg mx-auto leading-relaxed">
            Your vault is yours. Cards you earn stay in your collection.
          </p>
          <a href="/vault/legal" className="inline-block text-[10px] font-mono text-white/60 underline hover:text-white">
            Terms, rights &amp; takedowns
          </a>
        </div>
      </footer>

      {/* 18+ Age Gate Verification Modal */}
      <AnimatePresence>
        {ageGateCode && (
          <div className="fixed inset-0 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 z-[9999]">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-md bg-[#0c0a09] border-2 border-red-600 p-6 rounded-2xl flex flex-col gap-5 shadow-2xl relative"
            >
              <div className="absolute top-0 left-0 right-0 h-1 bg-red-600" />
              
              <div className="flex items-center gap-2 text-red-500 font-mono text-[9px] font-black uppercase tracking-widest">
                <span className="bg-red-950/40 border border-red-800/40 px-1.5 py-0.5 rounded text-[12px]">🔞</span>
                AGE VERIFICATION REQUIRED
              </div>

              <div className="space-y-1.5">
                <h2 className="text-base font-black font-mono tracking-wide uppercase text-white">
                  View Age-Restricted Content?
                </h2>
                <p className="text-[10px] text-zinc-400 font-mono leading-relaxed uppercase">
                  The decryption key <span className="text-[#39FF14] font-bold">"{ageGateCode}"</span> contains adult-themed mature material (Stella Luxx Stunner Gallery).
                  You must be 18 or older to view this content.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 mt-1">
                <button
                  onClick={() => {
                    localStorage.setItem('opt_18_confirmed', 'true');
                    let successMsg = "";
                    if (ageGateCode === 'stunnerofthemonthunlock') {
                      localStorage.setItem('opt_unlocked_stunner_section', 'true');
                      successMsg = "Stunner of the Month unlocked.";
                    } else if (ageGateCode === 'freebstella') {
                      localStorage.setItem('opt_free_stella_unlocked', 'true');
                      localStorage.setItem('opt_unlocked_stunner_section', 'true');
                      successMsg = "Stella Luxx unlocked in Slideshows.";
                    }
                    
                    audioManager.playSfx('song_completion', 0.85);
                    setRewardClaimed({
                      type: 'age_verification',
                      value: ageGateCode,
                      details: { skinUnlocked: successMsg }
                    });
                    setCodeState('success');
                    setAgeGateCode(null);
                    window.dispatchEvent(new Event('cheat_code_activated'));
                  }}
                  className="py-2.5 bg-red-600 hover:bg-red-500 border border-red-500 rounded-lg text-white font-mono text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer text-center"
                >
                  Yes, I am 18+
                </button>
                
                <button
                  onClick={() => {
                    audioManager.playSfx('error', 0.6);
                    setCodeError('Age check declined. Code not redeemed.');
                    setCodeState('error');
                    setAgeGateCode(null);
                  }}
                  className="py-2.5 bg-zinc-900 hover:bg-zinc-800 border border-white/10 rounded-lg text-white/60 hover:text-white font-mono text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer text-center"
                >
                  Cancel & Exit
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
}
