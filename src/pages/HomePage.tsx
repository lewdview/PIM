import { songRouteId } from '../lib/gen1';
import { useEffect, useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Layers, Flame, Star, Zap, Gift } from 'lucide-react';
import HeroCard from '../components/HeroCard';
import Quiet from '../components/Quiet';
import Gen0Shelf from '../components/Gen0Shelf';
import GenShopLinks from '../components/GenShopLinks';
import SolitaireCanvas from '../components/SolitaireCanvas';
import { useVaultStore } from '../store/useVaultStore';
import { useLoadingToast } from '../store/useLoadingToast';
import { useAuthStore } from '../store/useAuthStore';
import {
  getDropCard, hasClaimedToday, claimDailyCard,
  type OwnedCard,
} from '../services/vaultService';
import { audioManager } from '../game/audio';
import { getCurrentDay, getFeaturedDay } from '../utils/dayCalc';
import { RARITY_CONFIG, type Rarity } from '../utils/rarity';
import { useLocation } from 'wouter';
import TitleSpacer from '../components/TitleSpacer';
import TokenBundleShelf from '../components/TokenBundleShelf';

// ===== BRUTALIST TICKER =====
const TICKER_TEXT = 'PIM : TH3V4ULT — 365 DAYS OF DARK AND LIGHT — GEN 0 ARCHIVE — COLLECT. SELL. EARN. — DAILY DROPS — V⚡ TOKEN ECONOMY — RARITY PULLS — MYTHIC POSSIBLE — CLAIM NOW — ';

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

// ===== MAIN PAGE =====
export default function HomePage() {
  const [, setLocation] = useLocation();
  const [showSolitaire, setShowSolitaire] = useState(false);
  const {
    dailyCard, hasClaimed, tokenBalance, loadVaultData, setDailyCard, setHasClaimed,
    setCollection, startReveal, addToCollection, echoPrestigeScore, collection, setOptionsModalOpen
  } = useVaultStore();
  const user = useAuthStore(s => s.user);
  const [selectedCardForAction, setSelectedCardForAction] = useState<OwnedCard | null>(null);

  // ===== LIVING VAULT PARALLAX (Desktop Mouse + Mobile Gyroscope) =====
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const [audioForgeOnline, setAudioForgeOnline] = useState<boolean | null>(null);

  useEffect(() => {
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

    if (isTouchDevice && typeof DeviceOrientationEvent !== 'undefined') {
      // Mobile: gyroscope-based parallax via DeviceOrientationEvent
      const handleOrientation = (e: DeviceOrientationEvent) => {
        const gamma = e.gamma ?? 0; // Left-right tilt (-90 to 90)
        const beta  = e.beta  ?? 0; // Front-back tilt (-180 to 180)
        // Clamp to ±30° and normalize to -1..1
        const nx = Math.max(-1, Math.min(1, gamma / 30));
        const ny = Math.max(-1, Math.min(1, (beta - 45) / 30)); // 45° is natural phone holding angle
        setParallax(prev => ({
          x: prev.x + (nx * 8 - prev.x) * 0.12, // Smooth interpolation
          y: prev.y + (ny * 8 - prev.y) * 0.12,
        }));
      };

      // iOS 13+ requires explicit permission request
      const requestPermission = async () => {
        if (typeof (DeviceOrientationEvent as any).requestPermission === 'function') {
          try {
            const perm = await (DeviceOrientationEvent as any).requestPermission();
            if (perm === 'granted') {
              window.addEventListener('deviceorientation', handleOrientation, { passive: true });
            }
          } catch { /* permission denied — silently degrade */ }
        } else {
          window.addEventListener('deviceorientation', handleOrientation, { passive: true });
        }
      };
      requestPermission();
      return () => window.removeEventListener('deviceorientation', handleOrientation);
    } else {
      // Desktop: mouse-tracking parallax with rAF throttling (M9)
      let rafId: number | null = null;
      const handleMouseMove = (e: MouseEvent) => {
        if (rafId !== null) return;
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight / 2;
        const dx = (e.clientX - cx) / cx;
        const dy = (e.clientY - cy) / cy;

        rafId = requestAnimationFrame(() => {
          setParallax({ x: dx * 8, y: dy * 8 });
          rafId = null;
        });
      };
      window.addEventListener('mousemove', handleMouseMove, { passive: true });
      return () => {
        window.removeEventListener('mousemove', handleMouseMove);
        if (rafId !== null) cancelAnimationFrame(rafId);
      };
    }
  }, []);

  // ===== AUDIO FORGE DAEMON HEALTH CHECK (ITEM 8) — DEV ONLY =====
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let active = true;
    const controller = new AbortController();
    setAudioForgeOnline(false); // Default to fallback gracefully without console spam

    // Only attempt probe if explicitly configured or running locally
    fetch('http://localhost:8000/health', { method: 'GET', mode: 'cors', signal: controller.signal })
      .then(res => {
        if (active) setAudioForgeOnline(res.ok);
      })
      .catch(() => {
        if (active) setAudioForgeOnline(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const [isClaimingAnimation, setIsClaimingAnimation] = useState(false);
  const today = getCurrentDay();        // newest day that's out
  const featured = getFeaturedDay();    // today's free card







  // Load daily card + sync token balance
  useEffect(() => {
    // Checkouts opened before the shop moved come back to this page.
    if (window.location.search.includes('session_id=')) { setLocation(`/vault/reveal${window.location.search}`); return; }
    async function load() {
      const card = await getDropCard(featured);
      setDailyCard(card);
      const claimedStr = await hasClaimedToday(featured);
      setHasClaimed(claimedStr);
      await loadVaultData();
    }
    load();
  }, [featured, setDailyCard, setHasClaimed, setCollection, loadVaultData]);

  const handleClaim = useCallback(async () => {
    if (hasClaimed) return;

    if (!user) {
      alert('Sign in to claim.');
      return;
    }

    useLoadingToast.getState().show('Claiming today\'s drop…');
    try {
      const owned = await claimDailyCard(featured);
      useLoadingToast.getState().hide();
      if (owned) {
        setIsClaimingAnimation(true);
        addToCollection([owned]);
        setHasClaimed(true);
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
  }, [featured, hasClaimed, setHasClaimed, addToCollection, startReveal, setLocation, user]);



  const uniqueCards = new Set(collection.map(c => c.cardId)).size;
  const totalScore = collection.reduce((sum, c) => sum + (RARITY_CONFIG[c.card.rarity]?.points || 1), 0);
  const proofs = collection.filter(c => c.proof).length;

  return (
    <div
      className="flex-1 w-full"
      style={{
        paddingBottom: 'calc(var(--fc-safe-area-bottom, 0px) + env(safe-area-inset-bottom, 0px) + 6.5rem)',
      }}
    >
      {/* ===== TICKER ===== */}
      <BrutalistTicker />

      {/* ===== HERO SPLIT — Card + Claim ===== */}
      <section className="relative">
        {/* Ambient glow */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          <div className="absolute top-1/2 left-1/3 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[400px] rounded-full blur-[120px] opacity-15"
            style={{ background: 'radial-gradient(ellipse, #ff380040, transparent 70%)' }} />
        </div>

        <div className="max-w-6xl mx-auto px-4 md:px-8 pt-3 pb-8 lg:pt-4 lg:pb-12">
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_400px] gap-8 lg:gap-12 items-start">

            {/* LEFT: Hero card */}
            <div>
              <div className="flex justify-between items-center mb-1">
                <SectionLabel label="Today's Drop" accent="var(--color-neon-gold)" />
                {audioForgeOnline !== null && (
                  <div className="font-mono text-[9px] px-2 py-0.5 border rounded flex items-center gap-1.5"
                       style={{
                         borderColor: audioForgeOnline ? '#00F5D440' : '#FF380040',
                         color: audioForgeOnline ? '#00F5D4' : '#a1a1aa',
                         background: audioForgeOnline ? 'rgba(0,245,212,0.05)' : 'rgba(255,56,0,0.05)'
                       }}>
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: audioForgeOnline ? '#00F5D4' : '#71717a' }} />
                    {audioForgeOnline ? 'AUDIO FORGE ONLINE' : 'AUDIO FORGE FALLBACK'}
                  </div>
                )}
              </div>
              {dailyCard && (
                <div style={{
                  transform: `perspective(1000px) rotateY(${parallax.x}deg) rotateX(${-parallax.y}deg)`,
                  transition: 'transform 0.15s ease-out',
                  transformStyle: 'preserve-3d',
                }}>
                  <Quiet name="DAILY_CARD"><HeroCard
                    card={dailyCard}
                    hasClaimed={hasClaimed}
                    onClaim={handleClaim}
                    day={featured}
                  /></Quiet>
                </div>
              )}
            </div>

            {/* RIGHT: Stats + Claim rail */}
            <div className="space-y-5 lg:pt-12">

              {/* Stats stickers cluster */}
              <div>
                <SectionLabel label="Vault Stats" accent="var(--color-neon-cyan)" />
                <div className="flex flex-wrap gap-3">
                  <StatSticker icon={Layers} label="Total Cards" value={collection.length} color="var(--color-neon-cyan)" rot={-2} />
                  <StatSticker icon={Flame} label="Unique Drops" value={`${uniqueCards}/365`} color="var(--color-rarity-uncommon)" rot={1.5} />
                  <StatSticker icon={Zap} label="Prestige Score" value={echoPrestigeScore} color="var(--color-neon-gold)" rot={-1} />
                  {proofs > 0 && (
                    <StatSticker icon={Star} label="Proofs" value={proofs} color="var(--color-neon-purple)" rot={2.5} />
                  )}
                  <button
                    type="button"
                    onClick={() => { audioManager.playSfx('tap_nav', 0.1); setOptionsModalOpen(true); }}
                    className="btn-3d font-mono text-xs uppercase"
                    data-tone="quiet"
                  >
                    ⚙ VAULT OPTIONS
                  </button>
                </div>
              </div>

              {/* Token Balance widget (Click triggers Solitaire Easter Egg) */}
              <div>
                <SectionLabel label="Token Balance" accent="#ff9900" />
                <div
                  className="hw-panel p-4 cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all"
                  data-accent="gold"
                  onClick={() => {
                    audioManager.playSfx('open_chest', 0.85);
                    setShowSolitaire(true);
                  }}
                  title="Click to trigger Solitaire Easter Egg!"
                >
                  <div className="hw-well flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Zap size={22} className="animate-pulse" style={{ color: '#ffb800' }} />
                      <div>
                        <div className="text-[8.5px] font-mono font-bold uppercase text-white/50 tracking-[0.2em]">VAULT TOKENS</div>
                        <div
                          className="font-black leading-none mt-0.5 tabular-nums"
                          style={{ fontFamily: '"Impact", "Arial Black", sans-serif', fontSize: '34px', color: '#ffb800', letterSpacing: '-1px' }}
                        >
                          {tokenBalance.toLocaleString()}
                        </div>
                      </div>
                    </div>
                    <span className="hw-badge">V⚡ SPARKS</span>
                  </div>
                  <p className="text-[9.5px] font-mono text-white/50 mt-2.5 uppercase tracking-wider">
                    Burn duplicates for V⚡ sparks. Spend them on packs.
                  </p>
                </div>
              </div>

              {/* Day counter / archive info */}
              <div className="hw-panel p-4" data-accent="cyan">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[9px] font-mono font-bold uppercase tracking-[0.2em] text-white/55 flex items-center gap-2">
                    <span className="hw-led" data-color="cyan" />
                    ARCHIVE PROGRESS
                  </span>
                  <span className="hw-badge">{Math.round((today / 365) * 100)}%</span>
                </div>
                <div className="hw-well p-3">
                  <div className="text-xl font-black tabular-nums" style={{ fontFamily: '"Impact", "Arial Black", sans-serif' }}>
                    Day {today} <span className="opacity-45 text-base">/ 365</span>
                  </div>
                  <div className="mt-2 h-2 w-full rounded-full overflow-hidden bg-black/70 border border-white/10">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${(today / 365) * 100}%`,
                        background: 'linear-gradient(90deg, #ff3800, #ffb800, #00E5FF)',
                        boxShadow: '0 0 10px rgba(255, 184, 0, 0.5)',
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Hard divider */}
      <div className="h-px mx-4 md:mx-8 bg-white/10" />

      <section className="px-4 md:px-8 pt-6"><GenShopLinks /></section>

      <Quiet name="GEN0_SHELF"><Gen0Shelf /></Quiet>

      <div className="h-px mx-4 md:mx-8 bg-white/10" />

      {/* ===== THE FORGE CTA ===== */}
      <section className="py-8 px-4 md:px-8">
        <SectionLabel label="The Forge" accent="#ff3800" />
        <motion.div
          whileHover={{ scale: 1.008 }}
          onClick={() => setLocation('/vault/forge')}
          className="hw-panel relative overflow-hidden cursor-pointer p-6 sm:p-8"
          data-accent="vermilion"
        >
          <div className="scanlines absolute inset-0 opacity-10" />
          <div className="relative z-10 flex items-center justify-between flex-wrap gap-4">
            <div>
              <div className="hw-badge mb-2">
                <span className="hw-led" data-color="vermilion" />
                <span>BURN · FUSE · UPGRADE</span>
              </div>
              <h2 style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '32px', textTransform: 'uppercase',
                letterSpacing: '-0.02em', margin: 0,
                background: 'linear-gradient(135deg, #ff3800, #ffb800)',
                WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
              }}>
                The Forge
              </h2>
              <p className="text-[9.5px] font-mono uppercase tracking-[0.2em] text-white/60 mt-1">
                Burn cards for V⚡ sparks. Echoes return to the pack pool.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="hw-well px-3.5 py-2 flex items-center gap-1.5 font-mono text-xs font-black text-[#ffb800]">
                <Zap size={13} fill="currentColor" /> {tokenBalance.toLocaleString()} V⚡
              </div>
              <span className="btn-3d font-mono text-xs uppercase" data-tone="vermilion" data-size="sm">
                ENTER FORGE →
              </span>
            </div>
          </div>
        </motion.div>
      </section>

      {/* ===== REDEEM CODES CTA ===== */}
      <section className="py-8 px-4 md:px-8">
        <SectionLabel label="Promotions & Decryption" accent="var(--color-neon-gold)" />
        <motion.div
          whileHover={{ scale: 1.008 }}
          onClick={() => setLocation('/vault/claim')}
          className="hw-panel relative overflow-hidden cursor-pointer p-6 sm:p-8"
          data-accent="gold"
        >
          <div className="scanlines absolute inset-0 opacity-10" />
          <div className="relative z-10 flex items-center justify-between flex-wrap gap-4">
            <div>
              <div className="hw-badge mb-2">
                <span className="hw-led" data-color="gold" />
                <span>CIPHER CONSOLE · BONUS REWARDS</span>
              </div>
              <h2 style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '32px', textTransform: 'uppercase',
                letterSpacing: '-0.02em', margin: 0,
                background: 'linear-gradient(135deg, #ffd700, #ff9900)',
                WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
              }}>
                Redeem Center
              </h2>
              <p className="text-[9.5px] font-mono uppercase tracking-[0.2em] text-white/60 mt-1">
                Redeem a code for skins and bonus sparks
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="btn-3d font-mono text-xs uppercase" data-tone="gold" data-size="sm">
                <Gift size={14} /> DECRYPT CODE →
              </span>
            </div>
          </div>
        </motion.div>
      </section>

      <div className="h-px mx-4 md:mx-8 bg-white/10" />

      {/* ===== GEN 0 BANNER ===== */}
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.4 }}
        className="px-4 md:px-8 py-8 mb-4"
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
              <span style={{ color: 'var(--color-neon-gold)', fontWeight: 900 }}>Gen 0 cards never reissued.</span>
            </p>
          </div>
        </div>
      </motion.section>

      {/* Claim animation overlay */}
      {isClaimingAnimation && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,0.88)' }}
        >
          <div className="text-center space-y-4">
            <div className="text-6xl">🎉</div>
            <p className="text-2xl brutalist-title" style={{ '--neon-accent': 'var(--color-neon-gold)' } as any}>Card Claimed</p>
            <p className="text-sm font-mono" style={{ color: 'var(--color-text-muted)' }}>Revealing…</p>
          </div>
        </motion.div>
      )}

      {showSolitaire && <SolitaireCanvas onClose={() => setShowSolitaire(false)} />}
      <div className="h-8" />
    </div>
  );
}

