import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useChromeHold } from '../../hooks/useChromeHold';
import { useVaultStore, type RevealPackMeta } from '../../store/useVaultStore';
import type { OwnedCard } from '../../services/vaultService';
import { audioManager } from '../../game/audio';
import { RARITY_CONFIG, type Rarity } from '../../utils/rarity';
import { getCoverUrlForRarity, useSmartCoverArt, resolveSmartCoverUrl } from '../../utils/rarityArtwork';
import { get365CardVariantStyle, getPackCoverFallback, getPackMultiCovers } from '../../utils/cardVariants';
import { getFeaturedBombshellFoilCover, getRandomBombshellPackCover, isBombshellBonusCard } from '../../utils/bombshellCards';
import { farcasterService } from '../../services/farcasterService';
import { Share2, Check, Sparkles } from 'lucide-react';
import Card from '../Card';
import FoilPackFace from '../foil/FoilPackFace';
import { FOIL_TEAR_Y, FOIL_CONFETTI } from '../foil/foilTear';
import { buildSlashCut, defaultSlashCut, stripClip, bodyClip, seamPath, seamYAt, type SlashCut, type SlashPoint } from './slashTear';
import SlashTrail, { type TrailPoint } from './SlashTrail';
import SongUnlockReveal from './SongUnlockReveal';
import RarityBadge from '../RarityBadge';
import RarityRevealFX, { CardRimLight, type TierRevealState } from './RarityRevealFX';
import { getRevealProfile, reduceProfile } from './rarityRevealProfiles';
import {
  playAmbient, playCrinkle, playTension, playTear,
  playSnap, playShimmer, playNearMiss,
  playUnlockChime, playBombshellHeartbeat, playBombshellSwell,
  playBombshellShimmer, playTierCharge, playTierImpact, disposeAudioContext,
} from './audioEngine';
import BombshellBonusReveal from './BombshellBonusReveal';

// ── Types ────────────────────────────────────────────────────────────

type Phase =
  | 'preloading' // assets being fetched
  | 'idle'       // 0: floating pack
  | 'grip'       // 1: press-and-hold
  | 'tension'    // 2: pre-tear stretch
  | 'tearing'    // 3: tear starts
  | 'snap'       // 4: tear snap
  | 'pause'      // 5: reveal pause (anticipation)
  | 'rise'       // 6: card stack rises
  | 'flipping'   // 7: flip sequence
  | 'layout'     // 8: post layout (arc spread)
  | 'inspect';   // 9: inspection mode

interface ShardParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  angle: number;
  spin: number;
  alpha: number;
  decay: number;
  points: number;
}

interface Props {
  meta: RevealPackMeta;
  cards: OwnedCard[];
  accumulatedCards?: OwnedCard[];
  onComplete: () => void;
  onBuyAnother?: () => void;
  isRepurchasing?: boolean;
  onCastPull?: () => void;
  onSharePull?: () => void;
}

// ── Helpers ──────────────────────────────────────────────────────────


const isRareOrHigher = (r: Rarity) => getRevealProfile(r).highTier;

function shouldFakeNearMiss(): boolean {
  return Math.random() < 0.6;
}

function isUltraTrigger(): boolean {
  return Math.random() < 0.003;
}

// ── Grain Overlay ────────────────────────────────────────────────────

function GrainOverlay() {
  return (
    <div style={{
      position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 100,
      opacity: 0.06, mixBlendMode: 'overlay',
      background: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
    }} />
  );
}

// ===== PACK EMBLEM (Custom Icon) =====
function PackEmblem({ accent, size = 80, isBombshell = false }: { accent: string; size?: number; isBombshell?: boolean }) {
  return (
    <div className="relative flex justify-center items-center my-1 rounded-full mx-auto" style={{ width: size, height: size, boxShadow: `0 0 25px ${accent}40`, zIndex: 25 }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full" style={{ animation: 'spin-slow 16s linear infinite', transformOrigin: 'center', willChange: 'transform' }}>
        <path id="circlePath" d="M 50, 50 m -35, 0 a 35,35 0 1,1 70,0 a 35,35 0 1,1 -70,0" fill="transparent" />
        <text fill={accent} fontWeight="900" style={{ textTransform: 'uppercase', fontSize: isBombshell ? '7.5px' : '8.5px', textShadow: `0 0 10px ${accent}`, letterSpacing: '1px' }}>
          <textPath href="#circlePath" startOffset="0%">
            {isBombshell ? '💖 BOMBSHELL • PANIK ED. •' : 'TH3SCR1B3 • GEN 0 •'}
          </textPath>
          <textPath href="#circlePath" startOffset="50%">
            {isBombshell ? '💖 BOMBSHELL • PANIK ED. •' : 'TH3SCR1B3 • GEN 0 •'}
          </textPath>
        </text>
        <circle cx="50" cy="50" r="23" fill="none" stroke={accent} strokeWidth="1.5" strokeDasharray="3 3" opacity="0.8" />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="font-black" style={{ 
          fontSize: size * 0.44, 
          color: '#ffffff',
          WebkitTextFillColor: '#ffffff',
          fontFamily: '"Impact", "Arial Black", sans-serif',
          letterSpacing: '-1.5px',
          transform: 'scaleY(1.2) scaleX(0.9)',
          WebkitTextStroke: '1px #000000',
          textShadow: `0 0 15px ${accent}, 2px 2px 0 #000000`,
        }}>
          365
        </span>
      </div>
    </div>
  );
}

function CyberPackBagContents({ meta, sampleCard }: { meta: RevealPackMeta; sampleCard?: OwnedCard['card'] }) {
  const isBombshell = meta.category === 'bombshell' || meta.category === 'bombshell_token' || meta.label?.toLowerCase().includes('bombshell');
  const variant = get365CardVariantStyle(meta.category || meta.label);

  const countNum = (meta.cardCount && meta.cardCount >= 50) ? 50 : (meta.cardCount && meta.cardCount >= 25) ? 25 : (meta.cardCount && meta.cardCount >= 10) ? 10 : (meta.cardCount && meta.cardCount >= 5) ? 5 : (meta.cardCount && meta.cardCount >= 2) ? 2 : 1;
  const plural = countNum === 1 ? 'card' : 'cards';

  const foilCoverUrl = meta.coverImage || (isBombshell ? getRandomBombshellPackCover(countNum) : undefined);

  return (
    <>
      {/* Precision Cartridge Shell Frame */}
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', background: isBombshell ? 'linear-gradient(165deg, #13010b 0%, #2d031c 40%, #0d0108 100%)' : 'linear-gradient(175deg, #07070d 0%, #0d0e17 40%, #05060a 100%)', zIndex: 0 }}>
        {/* Carbon Weave Texture Layer */}
        <div className="cyber-carbon-weave absolute inset-0 opacity-40 pointer-events-none" />

        {/* Panik Cyber Ambient Neon Halo for Bombshell */}
        {isBombshell && (
          <div 
            className="absolute inset-0 pointer-events-none"
            style={{
              background: 'radial-gradient(circle at 50% 44%, rgba(255, 20, 147, 0.65) 0%, rgba(255, 0, 128, 0.35) 45%, rgba(255, 20, 147, 0.1) 60%, transparent 75%)',
              mixBlendMode: 'screen',
              zIndex: 1,
            }}
          />
        )}

        {/* Embedded Artwork Underplate */}
        {foilCoverUrl && (
          <div className="absolute inset-0 overflow-hidden pointer-events-none z-0 flex items-center justify-center">
            <motion.img
              src={foilCoverUrl}
              alt="Foil Artwork"
              className="w-full h-full object-cover pointer-events-none select-none"
              animate={isBombshell ? { scale: [1, 1.02, 1] } : { scale: [1.35, 1.42, 1.35] }}
              transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
              style={{
                filter: isBombshell ? 'contrast(1.2) saturate(1.35) brightness(1.05) drop-shadow(0 0 24px rgba(255,20,147,0.75))' : 'contrast(1.2) brightness(0.85)',
                mixBlendMode: isBombshell ? 'normal' : 'luminosity',
                opacity: isBombshell ? 1 : 0.45,
              }}
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = isBombshell ? '/data/packs/bs_cover.png' : `/data/packs/bombshell_top_${countNum}${plural}.jpg`;
              }}
            />
            {!isBombshell && (
              <div 
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: `linear-gradient(180deg, rgba(5,6,10,0.3) 0%, rgba(5,6,10,0.85) 70%, #05060a 100%)`,
                  mixBlendMode: 'multiply',
                }}
              />
            )}
          </div>
        )}

        {/* Animated Iridescent Panik Foil Shimmer */}
        {isBombshell && (
          <div
            className="absolute inset-0 pointer-events-none foil-holo-prism"
            style={{
              background: 'linear-gradient(115deg, transparent 20%, rgba(255, 20, 147, 0.4) 40%, rgba(255, 255, 255, 0.75) 50%, rgba(0, 229, 255, 0.4) 60%, transparent 80%)',
              mixBlendMode: 'color-dodge',
              opacity: 0.65,
              zIndex: 3,
            }}
          />
        )}

        {/* Dynamic Glow */}
        <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(ellipse at 50% 30%, ${meta.accent}40, transparent 65%)`, zIndex: 2 }} />
      </div>

      {/* Top and Bottom Gold Multi-Pin Bus Terminals */}
      <div className="cyber-bus-pins-top absolute inset-x-0 top-0 h-[18px]" style={{ zIndex: 25 }} />
      <div className="cyber-bus-pins-bottom absolute inset-x-0 bottom-0 h-[18px]" style={{ zIndex: 25 }} />

      {/* Dual Neon Light Conduits */}
      <div className="cyber-light-conduit-left" style={{ zIndex: 22, '--conduit-accent': meta.accent } as any} />
      <div className="cyber-light-conduit-right" style={{ zIndex: 22, '--conduit-accent': meta.accent } as any} />

      {/* TOP-LEFT: Laser Security Price Seal */}
      <div className="absolute left-3 top-7 pointer-events-none" style={{ zIndex: 30 }}>
        <div className="cyber-laser-stamp" style={{ '--stamp-accent': meta.accent, '--stamp-accent-glow': `${meta.accent}50`, borderColor: isBombshell ? '#FF1493' : undefined, padding: '3px 8px' } as any}>
          <span className="text-[5px] font-mono uppercase opacity-70 tracking-wider" style={{ color: isBombshell ? '#FF1493' : undefined }}>PRICE</span>
          <span className="text-[16px] font-black leading-none" style={{ fontFamily: 'Impact, sans-serif', color: '#fff', textShadow: `0 0 8px ${meta.accent}` }}>
            {meta.price || '$0.25'}
          </span>
        </div>
      </div>

      {/* BOTTOM-RIGHT: Capacity Stamp */}
      <div className="absolute right-3 bottom-7 pointer-events-none" style={{ zIndex: 30 }}>
        <div className="cyber-laser-stamp" style={{ '--stamp-accent': meta.accent, '--stamp-accent-glow': `${meta.accent}50`, borderColor: isBombshell ? '#FF1493' : undefined, padding: '2px 7px' } as any}>
          <span className="text-[5px] font-mono uppercase opacity-70" style={{ color: isBombshell ? '#FF1493' : undefined }}>CAPACITY</span>
          <span className="text-[13px] font-black leading-none" style={{ fontFamily: 'Impact, sans-serif', color: '#fff' }}>
            {meta.cardCount || 1}×
          </span>
        </div>
      </div>

      {/* CENTER GRAPHICS */}
      <div className="absolute inset-0 flex flex-col items-center justify-between pt-6 pb-6 px-4 pointer-events-none" style={{ zIndex: 20 }}>
        <div className="w-full h-3 mt-1" style={{
          borderBottom: `1.5px dashed ${meta.accent}60`,
        }} />

        <div className="flex flex-col items-center justify-center my-auto w-full px-2">
          <h3 
            className={`leading-[0.92] uppercase font-black text-center max-w-[230px] ${
              (meta.label || '').length > 18
                ? 'text-[18px] sm:text-[20px]'
                : (meta.label || '').length > 12
                  ? 'text-[21px] sm:text-[23px]'
                  : 'text-[25px] sm:text-[28px]'
            }`} 
            style={{
              color: '#ffffff',
              fontFamily: '"Impact", "Arial Black", sans-serif',
              letterSpacing: '0.02em',
              textShadow: `0 0 16px ${meta.accent}, 2px 2px 0 #000`,
              margin: '3px 0 5px 0',
            }}
          >
            {meta.label || (isBombshell ? 'BOMBSHELL' : 'CYBER CORE')}
          </h3>
          
          <PackEmblem accent={meta.accent} size={62} isBombshell={isBombshell} />
          
          <div className="text-center mt-2 w-full">
            <div className="inline-block">
              <div className="px-3 py-1 rounded bg-black/80 border border-white/15" style={{ boxShadow: `0 0 10px ${meta.accent}30` }}>
                <span className="text-[7px] sm:text-[7.5px] font-mono font-bold tracking-wider uppercase text-slate-300 whitespace-nowrap">
                  {isBombshell ? '💖 BOMBSHELL ANIME INSPIRED GRAFFITI CARDS 💖' : variant.tagline}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="h-2" />
      </div>

      <div style={{ position: 'absolute', inset: 0, border: `1.5px solid ${meta.accent}40`, borderRadius: '8px', pointerEvents: 'none', zIndex: 30 }} />
    </>
  );
}

function PackBagContents({ meta, sampleCard }: { meta: RevealPackMeta; sampleCard?: OwnedCard['card'] }) {
  return <CyberPackBagContents meta={meta} sampleCard={sampleCard} />;
}

// ── Slash seam: the glowing cut the finger leaves on the pack ─────────

function SlashSeam({ cut, accent, opacity = 1 }: { cut: SlashCut; accent: string; opacity?: number }) {
  const d = seamPath(cut);
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none', zIndex: 3, opacity }}
    >
      <path d={d} fill="none" stroke={accent} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" opacity={0.45} style={{ filter: 'blur(4px)' }} />
      <path d={d} fill="none" stroke="#000" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" opacity={0.85} />
      <path d={d} fill="none" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" style={{ filter: `drop-shadow(0 0 3px #fff) drop-shadow(0 0 8px ${accent})` }} />
    </svg>
  );
}

/** Light leaking out of the opened part of the cut. */
function SlashLight({ cut, accent, phase }: { cut: SlashCut; accent: string; phase: 'live' | 'tearing' | 'torn' }) {
  const from = phase === 'live' ? cut.from : 0;
  const to = phase === 'live' ? cut.to : 100;
  const strength = phase === 'live' ? 0.25 + cut.progress * 0.6 : 0.85;
  return (
    <motion.div
      initial={false}
      animate={phase === 'torn' ? { opacity: [0.9, 0.55, 0], scaleY: [1, 1.8, 2.2] } : { opacity: strength, scaleY: 1 }}
      transition={phase === 'torn' ? { duration: 1.1, ease: 'easeOut' } : { duration: 0.08 }}
      style={{
        position: 'absolute', left: `${from - (phase === 'live' ? 2 : 10)}%`, width: `${to - from + (phase === 'live' ? 4 : 20)}%`,
        top: `calc(${cut.tearY}% - 70px)`, height: '90px',
        transformOrigin: '50% 100%',
        background: `radial-gradient(60% 100% at 50% 100%, #fff 0%, ${accent} 35%, transparent 75%)`,
        filter: 'blur(6px)', mixBlendMode: 'screen', pointerEvents: 'none', zIndex: 3,
      }}
    />
  );
}

// ── Foil pack shell: the tear follows the player's slash across the tear strip ──

function FoilPackShell({ meta, phase, cut }: { meta: RevealPackMeta; phase: Phase; cut: SlashCut | null }) {
  const isBombshell = meta.category === 'bombshell' || meta.category === 'bombshell_token' || meta.label?.toLowerCase().includes('bombshell');
  const variant = get365CardVariantStyle(meta.category || meta.label);
  const countNum = meta.cardCount >= 50 ? 50 : meta.cardCount >= 25 ? 25 : meta.cardCount >= 10 ? 10 : meta.cardCount >= 5 ? 5 : meta.cardCount >= 2 ? 2 : 1;
  // Pick the cover once so the strip and the body show the same art
  const coverUrl = useMemo(
    () => meta.coverImage || (isBombshell ? getRandomBombshellPackCover(countNum) : getPackCoverFallback(meta.category)),
    [meta.coverImage, meta.category, isBombshell, countNum],
  );
  const fallbackCut = useMemo(() => defaultSlashCut(FOIL_TEAR_Y), []);
  const c = cut ?? fallbackCut;
  const isTearing = phase === 'tearing';
  const isTorn = ['snap', 'pause', 'rise', 'flipping', 'layout', 'inspect'].includes(phase);
  const isLive = !isTorn && !isTearing && !!cut && cut.progress > 0;
  // The strip hinges on the end the blade hasn't reached yet
  const hinge = c.dir === 1 ? '100% 12%' : '0% 12%';

  const face = (
    <FoilPackFace
      accent={meta.accent}
      label={meta.label || (isBombshell ? 'BOMBSHELL' : 'VAULT PACK')}
      coverUrl={coverUrl}
      fallbackCoverUrl={isBombshell ? '/data/packs/bs_cover.png' : undefined}
      category={meta.category}
      fullArt={isBombshell || meta.category === 'wax'}
      cardCount={meta.cardCount || 1}
      tagline={isBombshell ? 'Bombshell anime graffiti cards' : variant.tagline}
      active={!isTorn}
    />
  );

  return (
    <>
      {/* Pack body below the cut */}
      <motion.div
        initial={false}
        animate={isTorn ? { y: 34, opacity: 0.5, scale: 0.97 } : { y: 0, opacity: 1, scale: 1 }}
        transition={isTorn ? { duration: 0.45, ease: [0.22, 1, 0.36, 1] } : { duration: 0.2 }}
        style={{ position: 'absolute', inset: 0, clipPath: bodyClip(c) }}
      >
        {face}
      </motion.div>

      {/* Tear strip: peels up behind the blade, then flies off the way it was slashed */}
      <motion.div
        initial={false}
        animate={
          isTorn
            ? { x: c.dir * 90, y: -120, rotate: c.dir * 38, opacity: 0 }
            : isTearing
            ? { x: 0, y: -12, rotate: c.dir * -9, opacity: 1 }
            : isLive
            ? { x: 0, y: -1.5 - c.progress * 4, rotate: c.dir * -c.progress * 3, opacity: 1 }
            : { x: 0, y: 0, rotate: 0, opacity: 1 }
        }
        transition={isTorn ? { duration: 0.55, ease: [0.3, 0.6, 0.4, 1] } : isLive ? { duration: 0.06 } : { duration: 0.25, ease: 'easeOut' }}
        style={{ position: 'absolute', inset: 0, clipPath: stripClip(c), transformOrigin: hinge, zIndex: 2 }}
      >
        {face}
      </motion.div>

      {/* Hot seam where the blade has been */}
      {(isLive || isTearing) && <SlashSeam cut={isTearing ? { ...c, from: 0, to: 100, progress: 1 } : c} accent={meta.accent} />}

      {/* Light spilling out of the opening */}
      {(isLive || isTearing || isTorn) && (
        <SlashLight cut={c} accent={meta.accent} phase={isTorn ? 'torn' : isTearing ? 'tearing' : 'live'} />
      )}

      {/* Foil confetti off the tear, thrown the way the slash went */}
      {isTorn && phase === 'snap' && FOIL_CONFETTI.map((f, i) => (
        <motion.div
          key={i}
          initial={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
          animate={{ x: f.dx + c.dir * 40, y: [0, f.dy, f.dy + 140], rotate: f.rot, opacity: [1, 1, 0] }}
          transition={{ duration: 1.1, delay: f.delay, ease: 'easeOut' }}
          style={{
            position: 'absolute', left: `${f.x}%`, top: `${seamYAt(c, f.x)}%`,
            width: f.w, height: f.h, borderRadius: 1,
            background: `linear-gradient(135deg, hsl(${f.hue} 100% 80%), ${meta.accent}, hsl(${(f.hue + 120) % 360} 100% 70%))`,
            boxShadow: `0 0 6px ${meta.accent}`,
            pointerEvents: 'none', zIndex: 4,
          }}
        />
      ))}
    </>
  );
}

// ── Pack Shell (the bag visual) ──────────────────────────────────────

/** Tear line for each pack design, in % from the top. */
const CYBER_TEAR_Y = 49;

/** The pack style option is for Gen 0 packs. A wax pack always opens as printed. */
const usePackStyle = (category?: string) => {
  const style = useVaultStore((s) => s.packDesignStyle);
  return category === 'wax' ? 'classic_foil' : style;
};

function PackShell({ meta, phase, sampleCard, cut }: { meta: RevealPackMeta; phase: Phase; sampleCard?: OwnedCard['card']; cut: SlashCut | null }) {
  const packDesignStyle = usePackStyle(meta.category);
  if (packDesignStyle !== 'cyber_cartridge') return <FoilPackShell meta={meta} phase={phase} cut={cut} />;
  return <CyberPackShell meta={meta} phase={phase} sampleCard={sampleCard} cut={cut} />;
}

function CyberPackShell({ meta, phase, sampleCard, cut }: { meta: RevealPackMeta; phase: Phase; sampleCard?: OwnedCard['card']; cut: SlashCut | null }) {
  const isTorn = ['snap', 'pause', 'rise', 'flipping', 'layout', 'inspect'].includes(phase);
  const isTearing = phase === 'tearing';
  const fallbackCut = useMemo(() => defaultSlashCut(CYBER_TEAR_Y), []);
  const c = cut ?? fallbackCut;
  const isLive = !isTorn && !isTearing && !!cut && cut.progress > 0;
  const isBombshell = meta.category === 'bombshell' || meta.category === 'bombshell_token' || meta.label?.toLowerCase().includes('bombshell');

  return (
    <>
      {/* Intact pack — visible during idle/grip/tension */}
      <AnimatePresence>
        {!isTorn && !isTearing && (
          <motion.div
            key="intact"
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            style={{
              position: 'absolute', inset: 0, borderRadius: '8px', overflow: 'hidden',
              background: isBombshell ? '#000000' : (meta.gradient || '#0a0814'),
              boxShadow: `0 15px 40px rgba(0,0,0,0.8), 0 0 35px ${meta.accent}35`,
              border: '1.5px solid rgba(255,255,255,0.12)',
            }}
          >
            <PackBagContents meta={meta} sampleCard={sampleCard} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Live cut while the player is slashing */}
      {isLive && (
        <>
          <SlashLight cut={c} accent={meta.accent} phase="live" />
          <SlashSeam cut={c} accent={meta.accent} />
        </>
      )}

      {/* Tearing mask — visible during tear phase */}
      <AnimatePresence>
        {isTearing && (
          <motion.div
            key="tearing"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.08 }}
            style={{ position: 'absolute', inset: 0 }}
          >
            {/* Top seam stretching */}
            <motion.div
              initial={{ scaleY: 1 }}
              animate={{ scaleY: 1.08 }}
              transition={{ duration: 0.3 }}
              style={{
                position: 'absolute', inset: 0, borderRadius: '8px', overflow: 'hidden',
                background: isBombshell ? 'linear-gradient(165deg, #13010b 0%, #2d031c 40%, #0d0108 100%)' : (meta.gradient || '#0a0814'), transformOrigin: 'top center',
                boxShadow: isBombshell ? `8px 8px 0 #FF1493` : `8px 8px 0 #000`,
                border: '1.5px solid rgba(255,255,255,0.12)',
                willChange: 'transform, opacity',
              }}
            >
              <PackBagContents meta={meta} sampleCard={sampleCard} />
              {/* Glow leak at seam */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: [0, 0.8, 0.4, 0.9] }}
                transition={{ duration: 0.4 }}
                style={{
                  position: 'absolute', left: 0, right: 0, top: '46%', height: '10%',
                  background: `linear-gradient(180deg, transparent, ${meta.accent}99, transparent)`,
                  filter: 'blur(6px)',
                  zIndex: 40,
                }}
              />
            </motion.div>
            {/* Jitter edge fibers */}
            {Array.from({ length: 12 }).map((_, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 0 }}
                animate={{
                  opacity: [0, 0.8, 0],
                  y: [(Math.random() - 0.5) * 4, (Math.random() - 0.5) * 8],
                  x: [(Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6],
                }}
                transition={{ duration: 0.3, delay: i * 0.02 }}
                style={{
                  position: 'absolute',
                  left: `${8 + i * 7}%`, top: '48%',
                  width: '2px', height: '6px',
                  background: meta.accent, borderRadius: '1px',
                  filter: `blur(${Math.random()}px)`,
                  zIndex: 45,
                }}
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Torn halves — visible after snap */}
      <AnimatePresence>
        {isTorn && (
          <>
            <motion.div
              key="top-half"
              initial={{ rotateX: 0, x: 0, y: 0, opacity: 1 }}
              animate={{ rotateX: -45, x: c.dir * 24, y: -60, rotate: c.dir * 6, opacity: 0.3 }}
              transition={{ duration: 0.12, ease: [0.4, 0, 0.2, 1] }}
              style={{
                position: 'absolute', inset: 0,
                clipPath: stripClip(c),
                borderRadius: '8px', overflow: 'hidden',
                background: isBombshell ? 'linear-gradient(165deg, #13010b 0%, #2d031c 40%, #0d0108 100%)' : (meta.gradient || '#0a0814'), transformOrigin: 'top center',
                border: '1.5px solid rgba(255,255,255,0.12)',
              }}
            >
              <PackBagContents meta={meta} sampleCard={sampleCard} />
            </motion.div>
            <motion.div
              key="bottom-half"
              initial={{ y: 0, opacity: 1 }}
              animate={{ y: 12, opacity: 0.4 }}
              transition={{ duration: 0.12, ease: [0.4, 0, 0.2, 1] }}
              style={{
                position: 'absolute', inset: 0,
                clipPath: bodyClip(c),
                borderRadius: '8px', overflow: 'hidden',
                background: isBombshell ? 'linear-gradient(165deg, #13010b 0%, #2d031c 40%, #0d0108 100%)' : (meta.gradient || '#0a0814'),
                border: '1.5px solid rgba(255,255,255,0.12)',
              }}
            >
              <PackBagContents meta={meta} sampleCard={sampleCard} />
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

// ── Slash guide: shows where and which way to swipe ───────────────────

function SlashGuide({ tearY, accent, nudge }: { tearY: number; accent: string; nudge: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ duration: 0.4, delay: nudge ? 0 : 0.9 }}
      aria-hidden
      style={{ position: 'absolute', left: '-14%', right: '-14%', top: `${tearY}%`, height: 0, pointerEvents: 'none', zIndex: 6 }}
    >
      {/* Cut line */}
      <div style={{
        position: 'absolute', left: '10%', right: '10%', top: -1, height: 2,
        backgroundImage: `repeating-linear-gradient(90deg, rgba(255,255,255,0.85) 0 7px, transparent 7px 13px)`,
        filter: `drop-shadow(0 0 4px ${accent})`, opacity: 0.55,
      }} />
      {/* Ghost blade sweeping across */}
      <motion.div
        initial={{ left: '2%', opacity: 0 }}
        animate={{ left: ['2%', '2%', '96%', '96%'], opacity: [0, 1, 1, 0] }}
        transition={{ duration: nudge ? 0.9 : 1.6, times: [0, 0.12, 0.75, 1], repeat: nudge ? 2 : Infinity, repeatDelay: nudge ? 0.15 : 1.1, ease: 'easeInOut' }}
        style={{ position: 'absolute', top: -14, width: 28, height: 28, marginLeft: -14 }}
      >
        <div style={{
          position: 'absolute', right: 10, top: 12, width: 70, height: 4, borderRadius: 4,
          background: `linear-gradient(90deg, transparent, ${accent}, #fff)`,
          filter: `blur(1px) drop-shadow(0 0 6px ${accent})`,
        }} />
        <div style={{
          position: 'absolute', inset: 2, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.35) 45%, transparent 70%)',
          boxShadow: `0 0 14px ${accent}, 0 0 28px ${accent}`,
          border: '1.5px solid rgba(255,255,255,0.8)',
        }} />
      </motion.div>
    </motion.div>
  );
}

// ── FX Layer ─────────────────────────────────────────────────────────

function FXLayer({ phase }: { phase: Phase; accent: string }) {
  return (
    <>
      {/* Flash on snap */}
      <AnimatePresence>
        {phase === 'snap' && (
          <motion.div
            key="snap-flash"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.9, 0] }}
            transition={{ duration: 0.12 }}
            style={{ position: 'fixed', inset: 0, background: '#fff', zIndex: 300, pointerEvents: 'none' }}
          />
        )}
      </AnimatePresence>
      {/* Zoom pulse on snap */}
      <AnimatePresence>
        {phase === 'snap' && (
          <motion.div
            key="zoom-pulse"
            initial={{ scale: 1 }}
            animate={{ scale: 1.05 }}
            transition={{ duration: 0.12 }}
            style={{ position: 'fixed', inset: 0, zIndex: -1 }}
          />
        )}
      </AnimatePresence>
      {/* Rare reveal screen dim */}
      <AnimatePresence>
        {phase === 'flipping' && (
          <motion.div
            key="dim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.2 }}
            style={{ position: 'fixed', inset: 0, background: '#000', zIndex: 50, pointerEvents: 'none' }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

// ── Foil shimmer for rare cards ──────────────────────────────────────

const shimmerKeyframes = `
@keyframes cine-shimmer {
  0% { transform: translateX(-150%) skewX(-20deg); }
  100% { transform: translateX(150%) skewX(-20deg); }
}
`;

// ── Main Component ───────────────────────────────────────────────────

export default function PackContainer({ meta, cards: rawCards, accumulatedCards = rawCards, onComplete, onBuyAnother, isRepurchasing, onCastPull, onSharePull }: Props) {
  const isBombshellCardLike = (c: OwnedCard) => c.card?.cardSet === 'bombshell' || c.card?.coverUrl?.includes('girl-covers') || c.card?.coverUrl?.includes('rare_covers');
  const isBombshellPack = meta.category === 'bombshell' || meta.category === 'bombshell_token' || !!meta.label?.toLowerCase().includes('bombshell');
  // A regular pack whose cards are ALL Bombshells is still themed as a Bombshell pack.
  // A regular pack with only SOME Bombshells hit the bonus roll: keep the regular
  // theme so the extra card lands as a surprise.
  const isBombshell = isBombshellPack || (rawCards.length > 0 && rawCards.every(isBombshellCardLike));

  // Bonus Bombshells are revealed last so they close out the pack.
  const cards = useMemo(() => {
    if (isBombshell) return rawCards;
    const regular = rawCards.filter(c => !isBombshellBonusCard(c, false));
    const bonus = rawCards.filter(c => isBombshellBonusCard(c, false));
    return bonus.length ? [...regular, ...bonus] : rawCards;
  }, [rawCards, isBombshell]);
  const isBonusIndex = useCallback((i: number) => !isBombshell && !!cards[i] && isBombshellBonusCard(cards[i], false), [cards, isBombshell]);

  const stableCoverImage = useMemo(() => {
    if (meta.coverImage) return meta.coverImage;
    if (isBombshell) {
      const countNum = (meta.cardCount && meta.cardCount >= 50) ? 50 : (meta.cardCount && meta.cardCount >= 25) ? 25 : (meta.cardCount && meta.cardCount >= 10) ? 10 : (meta.cardCount && meta.cardCount >= 5) ? 5 : (meta.cardCount && meta.cardCount >= 2) ? 2 : 1;
      return getRandomBombshellPackCover(meta.category === 'bombshell_token' || countNum === 3 ? undefined : countNum);
    }
    return meta.coverImage;
  }, [meta.coverImage, isBombshell, meta.cardCount, meta.category]);

  const activeMeta = useMemo(() => ({
    ...meta,
    coverImage: stableCoverImage,
  }), [meta, stableCoverImage]);

  const [phase, setPhase] = useState<Phase>('preloading');
  const [flipIndex, setFlipIndex] = useState(-1); // current card being flipped
  const [flippedCards, setFlippedCards] = useState<Set<number>>(new Set());
  const [tierReveal, setTierReveal] = useState<TierRevealState | null>(null);
  const revealIdRef = useRef(0);
  const reduceMotion = useReducedMotion();
  const [nearMissFlash, setNearMissFlash] = useState(false);
  const [ultraTriggered, setUltraTriggered] = useState(false);
  const [inspectIndex, setInspectIndex] = useState<number | null>(null);
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [hasInteracted, setHasInteracted] = useState(false);
  const ambientStop = useRef<(() => void) | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const sequenceRunning = useRef(false);
  const abortRef = useRef(false); // Aborts in-flight reveal sequences on re-purchase

  const collection = useVaultStore(s => s.collection);
  const [firstUnlockCard, setFirstUnlockCard] = useState<OwnedCard | null>(null);
  const [bonusRevealCard, setBonusRevealCard] = useState<OwnedCard | null>(null);
  const bonusResolveRef = useRef<(() => void) | null>(null);
  const bonusShownRef = useRef<Set<string>>(new Set());
  const unlockResolveRef = useRef<(() => void) | null>(null);

  const checkFirstUnlock = useCallback((cardId: string) => {
    if (!collection || collection.length === 0) return true;
    const count = collection.filter(c => c && c.cardId === cardId).length;
    return count <= 1;
  }, [collection]);

  const [showFragmentDecrypter, setShowFragmentDecrypter] = useState(false);
  const [hasDecryptedFragments, setHasDecryptedFragments] = useState(false);
  const [shardsGranted, setShardsGranted] = useState(false);
  const [decrypterPhase, setDecrypterPhase] = useState<'idle' | 'shaking' | 'bursting' | 'revealed'>('idle');
  // Dock, player bar and 365 pill stay hidden for as long as the pack screen is up. The final
  // spread (layout / inspect) still has Continue, Cast and Share pinned to the bottom of this
  // full-screen overlay, and the phone dock sat right on top of Continue once it came back.
  // The chrome returns when the player leaves the reveal and this component unmounts.
  useChromeHold(cards.length > 0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<ShardParticle[]>([]);
  const animationFrameRef = useRef<number | null>(null);

  const [shareCopied, setShareCopied] = useState(false);

  const allCardsForShare = useMemo(() => {
    return (accumulatedCards && accumulatedCards.length > 0) ? accumulatedCards : cards;
  }, [accumulatedCards, cards]);

  const topCardForShare = useMemo(() => {
    if (!allCardsForShare || allCardsForShare.length === 0) return null;
    const order: Record<string, number> = { common: 0, uncommon: 1, rare: 2, legendary: 3, mythic: 4 };
    return [...allCardsForShare].sort((a, b) => {
      const scoreA = order[a.card?.rarity] ?? 0;
      const scoreB = order[b.card?.rarity] ?? 0;
      return scoreB - scoreA;
    })[0];
  }, [allCardsForShare]);

  const handleCastPull = useCallback(async () => {
    audioManager.playSfx('tap_nav', 0.15);
    if (onCastPull) {
      onCastPull();
      return;
    }
    const cardTitle = topCardForShare?.card?.title || 'Rare Drop';
    const rarity = (topCardForShare?.card?.rarity || 'rare').toUpperCase();
    const packLabel = meta.label || 'Booster Pack';
    const text = `⚡ Just pulled [${rarity}] "${cardTitle}" from a ${packLabel} in PIM : th3v4ult!\n\nRip packs and sync the 365 music vault on Base Mainnet 🃏🎛️`;
    const embedUrl = typeof window !== 'undefined' ? `${window.location.origin}/vault` : 'https://pim.th3scr1b3.art/vault';
    await farcasterService.composeCast({
      text,
      embeds: [embedUrl],
      channelKey: 'base',
    });
  }, [topCardForShare, meta.label, onCastPull]);

  const handleSharePull = useCallback(async () => {
    audioManager.playSfx('tap_nav', 0.15);
    if (onSharePull) {
      onSharePull();
      return;
    }
    const cardTitle = topCardForShare?.card?.title || 'Rare Drop';
    const rarity = (topCardForShare?.card?.rarity || 'rare').toUpperCase();
    const packLabel = meta.label || 'Booster Pack';
    const text = `⚡ Just pulled [${rarity}] "${cardTitle}" from a ${packLabel} in PIM : th3v4ult!\n\nRip packs and sync the 365 music vault on Base Mainnet 🃏🎛️`;
    const embedUrl = typeof window !== 'undefined' ? `${window.location.origin}/vault` : 'https://pim.th3scr1b3.art/vault';

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `PIM Vault Pull — [${rarity}] ${cardTitle}`,
          text,
          url: embedUrl,
        });
        return;
      } catch (err: any) {
        if (err.name === 'AbortError') return;
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(`${text}\n${embedUrl}`);
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2500);
      } catch (err) {
        console.warn('Clipboard write failed', err);
      }
    }
  }, [topCardForShare, meta.label, onSharePull]);

  // Adjust canvas size when fragment decrypter is shown
  useEffect(() => {
    if (!showFragmentDecrypter) return;
    
    const timer = setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const resize = () => {
        const parent = canvas.parentElement;
        if (parent) {
          canvas.width = parent.clientWidth;
          canvas.height = parent.clientHeight;
        }
      };

      resize();
      window.addEventListener('resize', resize);
      
      return () => {
        window.removeEventListener('resize', resize);
      };
    }, 50);

    return () => {
      clearTimeout(timer);
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [showFragmentDecrypter]);

  interface FragmentReward {
    cardId: string;
    title: string;
    artist: string;
    coverArt: string | null;
    rarity: Rarity;
    added: number;
    oldTotal: number;
    newTotal: number;
    unlocked: boolean;
  }

  function FragmentRewardImgItem({ coverUrl, rarity, title }: { coverUrl: string | null; rarity: Rarity; title: string }) {
    const { src, handleError } = useSmartCoverArt(coverUrl, rarity);
    const rarityColor = RARITY_CONFIG[rarity]?.color || '#fff';

    return src ? (
      <img
        src={src}
        alt={title}
        onError={handleError}
        className="w-14 h-14 object-cover border-2 border-black flex-shrink-0"
        style={{ boxShadow: '2px 2px 0 #000' }}
      />
    ) : (
      <div
        className="w-14 h-14 border-2 border-black flex-shrink-0 flex items-center justify-center font-black"
        style={{
          background: rarityColor,
          color: '#000',
          boxShadow: '2px 2px 0 #000',
          fontFamily: 'Impact, sans-serif'
        }}
      >
        {rarity.substring(0, 2).toUpperCase()}
      </div>
    );
  }
  const [fragmentRewards, setFragmentRewards] = useState<FragmentReward[]>([]);

  // Grant shards for the current pack's cards. Called automatically on pack open;
  // the decrypter button is now just a visual reveal, not the grant trigger.
  // Granted per pack (never over accumulatedCards) so "buy another" repurchases
  // can't re-grant earlier packs' shards.
  const grantPackShards = useCallback(() => {
    const grouped: { [cardId: string]: { card: OwnedCard['card']; totalGain: number } } = {};

    cards.forEach((owned) => {
      const card = owned.card;
      const rarity = card.rarity as Rarity;
      let gain = 2;
      if (rarity === 'uncommon') gain = 3;
      else if (rarity === 'rare') gain = 5;
      else if (rarity === 'legendary' || rarity === 'mythic') gain = 10;

      if (!grouped[card.id]) {
        grouped[card.id] = {
          card,
          totalGain: 0
        };
      }
      grouped[card.id].totalGain += gain;
    });

    const rewards: FragmentReward[] = Object.values(grouped).map(({ card, totalGain }) => {
      const rarity = card.rarity as Rarity;
      const oldTotal = useVaultStore.getState().fragments[card.id] ?? 0;
      const newTotal = Math.min(10, oldTotal + totalGain);

      // Sync fragment count to database and store state ONLY ONCE per pack session.
      // Dev fixture packs show the tally but never write their mock cards' shards.
      if (!meta.fixture) useVaultStore.getState().syncFragments(card.id, newTotal);

      return {
        cardId: card.id,
        title: card.title,
        artist: (card as any).artist || 'TH3SCR1B3',
        coverArt: card.coverUrl || null,
        rarity,
        added: totalGain,
        oldTotal,
        newTotal,
        unlocked: newTotal >= 10 && oldTotal < 10,
      };
    });

    setFragmentRewards(rewards);
    setShardsGranted(true);
    return rewards;
  }, [cards, meta.fixture]);

  // Auto-grant shards when the pack opens — no manual decrypter click required.
  // Re-fires for each new pack (shardsGranted is cleared by the cards-change reset).
  useEffect(() => {
    if (!shardsGranted && cards.length > 0) {
      grantPackShards();
    }
  }, [shardsGranted, cards, grantPackShards]);

  const handleStartDecrypter = useCallback(() => {
    // Shards are already granted on pack open; this just reveals the visual tally.
    if (!shardsGranted) {
      grantPackShards();
    }
    if (hasDecryptedFragments) {
      setShowFragmentDecrypter(true);
      setDecrypterPhase('revealed');
      return;
    }

    setHasDecryptedFragments(true);
    setShowFragmentDecrypter(true);
    setDecrypterPhase('idle');
  }, [hasDecryptedFragments, shardsGranted, grantPackShards]);


  // ── Manage Ambient Audio & State Reset ──────────────────────────
  useEffect(() => {
    // Abort any in-flight reveal sequence from the previous cards
    abortRef.current = true;

    // Stop previous ambient audio
    ambientStop.current?.();
    ambientStop.current = null;

    // Allow new sequence after a tick (to let the abort propagate)
    const resetTimer = setTimeout(() => {
      abortRef.current = false;
    }, 50);

    // Reset visual state
    setPhase('preloading');
    setFlipIndex(-1);
    setFlippedCards(new Set());
    setNearMissFlash(false);
    setUltraTriggered(false);
    setInspectIndex(null);
    setExpandedIndex(null);
    setHasInteracted(false);
    sequenceRunning.current = false;
    
    // Reset decrypter states
    setShowFragmentDecrypter(false);
    setHasDecryptedFragments(false);
    setDecrypterPhase('idle');
    setFragmentRewards([]);
    setShardsGranted(false);

    return () => {
      clearTimeout(resetTimer);
      abortRef.current = true;
      ambientStop.current?.();
      ambientStop.current = null;
      disposeAudioContext();
    };
  }, [cards]);

  // Audio trigger on interaction
  useEffect(() => {
    if (hasInteracted && !ambientStop.current) {
        ambientStop.current = playAmbient();
    }
  }, [hasInteracted]);

  // ── Preloading Hook ────────────────────────────────────────────────
  useEffect(() => {
    let isCancelled = false;
    bonusShownRef.current = new Set();
    bonusResolveRef.current = null;
    setBonusRevealCard(null);

    async function preloadAssets() {
      const urls = new Set<string>();

      // Pre-resolve smart cover URLs for all cards in parallel before reveal phase
      await Promise.all(
        cards.map(async (owned) => {
          try {
            const workingCover = await resolveSmartCoverUrl(owned.card.coverUrl, owned.card.rarity);
            if (workingCover) urls.add(workingCover);
            if (owned.card.holographicUrl) urls.add(owned.card.holographicUrl);
          } catch {
            // non-fatal
          }
        })
      );

      const preloadPromise = Promise.all(
        Array.from(urls).map(url => new Promise((resolve) => {
          const img = new Image();
          img.onload = resolve;
          img.onerror = resolve; // Continue on error prevents total hang
          img.src = url;
        }))
      );

      // Failsafe timeout — 1200ms max ensures immediate interaction
      const timeoutPromise = new Promise(resolve => setTimeout(resolve, 1200));
      
      await Promise.race([preloadPromise, timeoutPromise]);
      if (!isCancelled) setPhase('idle');
    }

    preloadAssets();
    return () => { isCancelled = true; };
  }, [cards]);

  // Fast Reveal Handler for Multi-Card Packs
  const handleFastReveal = useCallback(() => {
    abortRef.current = true;
    setFlippedCards(new Set(cards.map((_, i) => i)));
    setPhase('layout');
    setTierReveal(null);
    setNearMissFlash(false);
    setUltraTriggered(false);
    sequenceRunning.current = false;
    audioManager.playSfx('open_chest', 0.8);
    // Release a reveal-loop await if one is pending, then show any bonus not yet seen
    bonusResolveRef.current?.();
    bonusResolveRef.current = null;
    const unseenBonus = cards.find((c, i) => isBonusIndex(i) && !bonusShownRef.current.has(c.id));
    if (unseenBonus) {
      bonusShownRef.current.add(unseenBonus.id);
      setBonusRevealCard(unseenBonus);
    } else {
      setBonusRevealCard(null);
    }
  }, [cards, isBonusIndex]);

  // ── Timeline Controller (Post-Snap Reveal) ─────────────────────────

  const triggerRevealSequence = useCallback(async (opts?: { slashed?: boolean }) => {
    if (sequenceRunning.current) return;
    if (abortRef.current) return;
    sequenceRunning.current = true;

    // Abortable wait — returns true if aborted
    const abortableWait = (ms: number) =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(abortRef.current), ms);
        // Check immediately in case abort was set before this call
        if (abortRef.current) {
          clearTimeout(timer);
          resolve(true);
        }
      });

    // Phase 3 & 4: TEAR START & SNAP
    setPhase('tearing');
    if (isBombshell) {
      playTear();
      playBombshellSwell();
    } else {
      playTear();
    }
    // A hand-slashed pack is already cut: just let the strip peel before it snaps off
    if (await abortableWait(opts?.slashed ? 150 : 400)) return;

    setPhase('snap');
    if (isBombshell) {
      playSnap();
      playBombshellShimmer();
    } else {
      playSnap();
    }
    // Give the hand-torn strip time to fly off before the cards take over
    if (await abortableWait(opts?.slashed ? 420 : 300)) return;

    // Phase 5: REVEAL PAUSE — anticipation builder
    setPhase('pause');
    if (isBombshell) {
      playBombshellShimmer();
    } else {
      playShimmer();
    }
    if (await abortableWait(1000)) return;

    // Phase 6: CARD STACK RISE
    setPhase('rise');
    if (await abortableWait(800)) return;

    // Phase 7: FLIP SEQUENCE
    setPhase('flipping');
    ambientStop.current?.(); // kill ambient
    ambientStop.current = null;

    for (let i = 0; i < cards.length; i++) {
      if (abortRef.current) return;
      setFlipIndex(i);
      const card = cards[i];
      const rarity = card.card.rarity as Rarity;

      if (isBonusIndex(i)) {
        // Bonus Bombshell: cut away to its own reveal, then drop it into the spread
        if (await abortableWait(450)) return;
        bonusShownRef.current.add(card.id);
        await new Promise<void>((resolve) => {
          bonusResolveRef.current = resolve;
          setBonusRevealCard(card);
        });
        setBonusRevealCard(null);
        setFlippedCards(prev => new Set(prev).add(i));
        playBombshellShimmer();
        if (await abortableWait(700)) return;
      } else {
      const baseProfile = getRevealProfile(rarity);
      const profile = reduceMotion ? reduceProfile(baseProfile) : baseProfile;
      const revealId = ++revealIdRef.current;

      // Near-miss tease (60% on rare+): flash a higher tier before the build
      if (profile.highTier && shouldFakeNearMiss() && i > 0 && !isBombshell) {
        setNearMissFlash(true);
        playNearMiss();
        if (await abortableWait(250)) return;
        setNearMissFlash(false);
      }

      // CHARGE — the build-up already tells you the tier
      if (profile.chargeMs > 0) {
        setTierReveal({ id: revealId, stage: 'charge', profile });
        playTierCharge(profile.tier, profile.chargeMs / 1000);
        if (isBombshell && profile.highTier) playBombshellHeartbeat();
        if (await abortableWait(profile.chargeMs)) return;
      }

      // IMPACT — the card turns
      setFlippedCards(prev => new Set(prev).add(i));
      setTierReveal({ id: revealId, stage: 'impact', profile });
      playTierImpact(profile.tier);
      if (rarity === 'mythic') {
        audioManager.playSfx('hidden_secret_found', 1.0);
      }
      if (isBombshell && profile.highTier) {
        playBombshellShimmer();
      }
      if (await abortableWait(profile.impactMs)) return;

      // AFTERGLOW — linger on the card
      setTierReveal({ id: revealId, stage: 'afterglow', profile });

      // Ultra trigger check (0.3%, rare+)
      if (profile.highTier && isUltraTrigger()) {
        setUltraTriggered(true);
        if (await abortableWait(1000)) return;
        setUltraTriggered(false);
      }

      if (await abortableWait(profile.holdMs)) return;
      setTierReveal(null);
      }

      // First-time card unlock overlay step (paused until resolved)
      if (checkFirstUnlock(card.card.id)) {
        setFirstUnlockCard(card);
        await new Promise<void>((resolve) => {
          unlockResolveRef.current = resolve;
        });
        setFirstUnlockCard(null);
        if (await abortableWait(400)) return;
      }
    }

    if (abortRef.current) return;

    // Phase 8: POST LAYOUT
    setPhase('layout');
    sequenceRunning.current = false;
    // We now pause here for the user to examine the cards and click continue.
  }, [cards, isBombshell, reduceMotion, isBonusIndex]);

  // ── Slash-to-rip ────────────────────────────────────────────────────
  // Finger or mouse goes down anywhere, then sweeps across the pack. The cut
  // opens behind the pointer along the tear line, shaped by the stroke; crossing
  // most of the pack rips it. Letting go early heals the cut.

  const packDesignStyle = usePackStyle(meta.category);
  const tearY = packDesignStyle === 'cyber_cartridge' ? CYBER_TEAR_Y : FOIL_TEAR_Y;
  const tearBand = packDesignStyle === 'cyber_cartridge' ? 7 : 3.5;
  const packRef = useRef<HTMLDivElement>(null);
  const trailRef = useRef<TrailPoint[]>([]);
  const [cut, setCut] = useState<SlashCut | null>(null);
  const [slashNudge, setSlashNudge] = useState(0);
  const slashRef = useRef<{
    pointerId: number;
    points: SlashPoint[];
    from: number; to: number;
    firstX: number | null;
    travel: number;
    lastScreen: { x: number; y: number; t: number };
    recent: Array<{ x: number; t: number }>;
    buzzStep: number;
    tensed: boolean;
    raf: number;
  } | null>(null);
  const SLASH_RIP_AT = 0.9;      // crossing this much rips immediately
  const SLASH_FLICK_AT = 0.55;   // a fast flick that crossed this much rips on release

  const buzz = (pattern: number | number[]) => {
    try { navigator.vibrate?.(pattern); } catch { /* not supported */ }
  };

  const completeSlash = useCallback((dir: 1 | -1, points: SlashPoint[]) => {
    const s = slashRef.current;
    if (s) cancelAnimationFrame(s.raf);
    slashRef.current = null;
    setCut(buildSlashCut(points, { tearY, band: tearBand, from: 0, to: 100, dir }));
    buzz([14, 30, 36]);
    triggerRevealSequence({ slashed: true });
  }, [tearY, tearBand, triggerRevealSequence]);

  const healSlash = useCallback((wasTap: boolean) => {
    const s = slashRef.current;
    if (s) cancelAnimationFrame(s.raf);
    slashRef.current = null;
    setCut(null);
    setPhase((p) => (p === 'grip' || p === 'tension' ? 'idle' : p));
    if (wasTap) setSlashNudge((n) => n + 1);
  }, []);

  const handleSlashDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'idle' || slashRef.current) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button, a, [role="link"], input')) return;
    const container = containerRef.current;
    if (!container) return;
    try { container.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const now = performance.now();
    const cr = container.getBoundingClientRect();
    slashRef.current = {
      pointerId: e.pointerId, points: [], from: 101, to: -1, firstX: null, travel: 0,
      lastScreen: { x: e.clientX, y: e.clientY, t: now },
      recent: [{ x: e.clientX, t: now }],
      buzzStep: 0, tensed: false, raf: 0,
    };
    trailRef.current.push({ x: e.clientX - cr.left, y: e.clientY - cr.top, t: now, onPack: false });
    setPhase('grip');
    playCrinkle();
    if (isBombshell) playBombshellHeartbeat();
  }, [phase, isBombshell]);

  const handleSlashMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const s = slashRef.current;
    const container = containerRef.current;
    const pack = packRef.current;
    if (!s || e.pointerId !== s.pointerId || !container || !pack) return;
    const cr = container.getBoundingClientRect();
    const pr = pack.getBoundingClientRect();
    // Coalesced events keep fast swipes smooth on 120 Hz screens
    const events = (e.nativeEvent.getCoalescedEvents?.() ?? []) as PointerEvent[];
    const samples = events.length ? events : [e.nativeEvent];
    const now = performance.now();

    for (const ev of samples) {
      const lx = ((ev.clientX - pr.left) / pr.width) * 100;
      const ly = ((ev.clientY - pr.top) / pr.height) * 100;
      const onPack = ly > -15 && ly < 115;
      s.travel += Math.hypot(ev.clientX - s.lastScreen.x, ev.clientY - s.lastScreen.y);
      // Count the part of the pack the blade swept since the last sample
      const prevLx = ((s.lastScreen.x - pr.left) / pr.width) * 100;
      if (onPack) {
        const lo = Math.max(0, Math.min(prevLx, lx));
        const hi = Math.min(100, Math.max(prevLx, lx));
        if (hi > lo) {
          s.from = Math.min(s.from, lo);
          s.to = Math.max(s.to, hi);
        }
        if (lx >= -5 && lx <= 105) {
          if (s.firstX === null) s.firstX = lx;
          s.points.push({ x: lx, y: ly });
        }
      }
      s.lastScreen = { x: ev.clientX, y: ev.clientY, t: now };
      trailRef.current.push({ x: ev.clientX - cr.left, y: ev.clientY - cr.top, t: now, onPack: onPack && lx >= 0 && lx <= 100 });
    }
    s.recent.push({ x: e.clientX, t: now });
    while (s.recent.length > 2 && now - s.recent[0].t > 90) s.recent.shift();

    const progress = s.to > s.from ? (s.to - s.from) / 100 : 0;
    const lastX = s.points.length ? s.points[s.points.length - 1].x : 50;
    const dir: 1 | -1 = s.firstX !== null && lastX < s.firstX ? -1 : 1;

    // Haptic ticks as the blade bites through the foil
    const step = Math.floor(progress / 0.15);
    if (step > s.buzzStep) { s.buzzStep = step; buzz(6); }
    if (!s.tensed && progress > 0.3) {
      s.tensed = true;
      setPhase('tension');
      playTension();
    }

    if (progress >= SLASH_RIP_AT) {
      completeSlash(dir, s.points);
      return;
    }
    if (progress > 0 && !s.raf) {
      s.raf = requestAnimationFrame(() => {
        const cur = slashRef.current;
        if (!cur) return;
        cur.raf = 0;
        setCut(buildSlashCut(cur.points, { tearY, band: tearBand, from: cur.from, to: cur.to, dir }));
      });
    }
  }, [completeSlash, tearY, tearBand]);

  const handleSlashUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const s = slashRef.current;
    if (!s || e.pointerId !== s.pointerId) return;
    try { containerRef.current?.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    const progress = s.to > s.from ? (s.to - s.from) / 100 : 0;
    const first = s.recent[0];
    const last = s.recent[s.recent.length - 1];
    const speed = first && last && last.t > first.t ? Math.abs(last.x - first.x) / (last.t - first.t) : 0; // px/ms
    const lastX = s.points.length ? s.points[s.points.length - 1].x : 50;
    const dir: 1 | -1 = s.firstX !== null && lastX < s.firstX ? -1 : 1;
    if (e.type === 'pointerup' && progress >= SLASH_FLICK_AT && speed > 0.6) {
      completeSlash(dir, s.points);
    } else {
      healSlash(e.type === 'pointerup' && s.travel < 8);
    }
  }, [completeSlash, healSlash]);

  // Keyboard: Enter / Space draws the blade across for you
  const autoSlash = useCallback(() => {
    if (phase !== 'idle' || slashRef.current) return;
    setPhase('grip');
    playCrinkle();
    const start = performance.now();
    const dur = reduceMotion ? 120 : 420;
    const pts: SlashPoint[] = [];
    const tick = () => {
      const t = Math.min(1, (performance.now() - start) / dur);
      const x = t * 100;
      pts.push({ x, y: tearY + Math.sin(t * Math.PI * 2) * 2 });
      if (t >= 1) { completeSlash(1, pts); return; }
      setCut(buildSlashCut(pts, { tearY, band: tearBand, from: 0, to: x, dir: 1 }));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [phase, reduceMotion, tearY, tearBand, completeSlash]);

  // A new pack starts uncut
  useEffect(() => {
    if (phase === 'preloading') { setCut(null); trailRef.current = []; }
  }, [phase]);

  // ── Hover/Inspect/Lock Logic ─────────────────────────────────────────

  const handleCardHover = (index: number | null) => {
    if (phase !== 'layout' && phase !== 'inspect') return;
    setInspectIndex(index);
    if (index !== null) setPhase('inspect');
    else setPhase('layout');
  };

  const handleCardClick = (index: number) => {
    if (phase !== 'layout' && phase !== 'inspect') return;
    setExpandedIndex(prev => prev === index ? null : index);
  };

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!containerRef.current) return;
    if (!hasInteracted) setHasInteracted(true);
    const rect = containerRef.current.getBoundingClientRect();
    setMousePos({
      x: ((e.clientX - rect.left) / rect.width - 0.5) * 2,
      y: ((e.clientY - rect.top) / rect.height - 0.5) * 2,
    });
  }, [hasInteracted]);

  const triggerShardBurst = useCallback(() => {
    setDecrypterPhase('bursting');
    playTear();
    playSnap();

    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const rewardColors = fragmentRewards.map(r => RARITY_CONFIG[r.rarity]?.color).filter(Boolean);
    const colors = rewardColors.length > 0 ? rewardColors : [
      '#39FF14', // Neon Green
      '#00F0FF', // Neon Cyan
      '#FF007F', // Neon Pink
      '#FFB800', // Neon Gold
      '#BD00FF', // Neon Purple
    ];

    const particles: ShardParticle[] = [];
    const count = Math.max(80, Math.min(150, fragmentRewards.length * 20));
    
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 4 + Math.random() * 9;
      
      particles.push({
        x: centerX,
        y: centerY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 5, // Shoot upward bias
        size: 5 + Math.random() * 8,
        color: colors[Math.floor(Math.random() * colors.length)],
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.2,
        alpha: 1,
        decay: 0.012 + Math.random() * 0.012,
        points: Math.floor(Math.random() * 3) + 3, // 3 to 5 points
      });
    }

    particlesRef.current = particles;

    let startTimestamp: number | null = null;
    const loop = (timestamp: number) => {
      if (!startTimestamp) startTimestamp = timestamp;
      const elapsed = timestamp - startTimestamp;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const activeParticles = particlesRef.current.filter((p) => p.alpha > 0);
      
      for (const p of activeParticles) {
        // Apply physics
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.16; // Gravity
        p.vx *= 0.97; // Drag
        p.vy *= 0.97;
        p.angle += p.spin;
        p.alpha -= p.decay;

        // Draw glowing crystal shard
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = p.color;
        ctx.shadowBlur = 12;
        ctx.shadowColor = p.color;

        ctx.beginPath();
        for (let j = 0; j < p.points; j++) {
          const shardAngle = (j * Math.PI * 2) / p.points;
          const r = j % 2 === 0 ? p.size : p.size / 2; // Make it star-like/crystal-like
          const px = Math.cos(shardAngle) * r;
          const py = Math.sin(shardAngle) * r;
          if (j === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      particlesRef.current = activeParticles;

      // Transition to revealed phase once particles settle
      if (elapsed > 1500) {
        setDecrypterPhase('revealed');
        playShimmer();

        const hasUnlocks = fragmentRewards.some(r => r.unlocked);
        if (hasUnlocks) {
          setTimeout(() => {
            playUnlockChime();
          }, 400);
        }
      }

      if (activeParticles.length > 0 || elapsed < 1600) {
        animationFrameRef.current = requestAnimationFrame(loop);
      }
    };

    animationFrameRef.current = requestAnimationFrame(loop);
  }, [fragmentRewards]);

  const handleDecryptPodTap = useCallback(() => {
    if (decrypterPhase !== 'idle') return;
    setDecrypterPhase('shaking');
    playTension();
    
    setTimeout(() => {
      triggerShardBurst();
    }, 800);
  }, [decrypterPhase, triggerShardBurst]);


  // ── Card offset properties ──────────────────────────────

  const showPack = ['idle', 'grip', 'tension', 'tearing', 'snap'].includes(phase);
  const showCards = ['pause', 'rise', 'flipping', 'layout', 'inspect'].includes(phase);

  return (
    <div
      ref={containerRef}
      data-pack-phase={phase}
      onMouseMove={handleMouseMove}
      onPointerDown={handleSlashDown}
      onPointerMove={handleSlashMove}
      onPointerUp={handleSlashUp}
      onPointerCancel={handleSlashUp}
      style={{
        touchAction: showPack ? 'none' : undefined,
        userSelect: 'none', WebkitUserSelect: 'none',
        position: 'fixed', inset: 0, zIndex: 80,
        background: '#050402',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden', cursor: ['idle', 'grip', 'tension'].includes(phase) ? 'crosshair' : 'default',
      }}
    >
      <style>{shimmerKeyframes}</style>
      <GrainOverlay />
      <FXLayer phase={phase} accent={meta.accent} />
      <SlashTrail pointsRef={trailRef} accent={meta.accent} running={showPack} zIndex={60} />

      {/* ── PRELOADING UI ───────────────────────────────────────── */}
      <AnimatePresence>
        {phase === 'preloading' && (
          <motion.div
            key="preloader"
            exit={{ opacity: 0 }}
            style={{
              position: 'absolute', inset: 0,
              display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center',
              zIndex: 400, background: '#050402'
            }}
          >
            <motion.div
              animate={{ rotate: 360 }}
              transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }}
              style={{
                width: '40px', height: '40px',
                border: '2px solid rgba(255,255,255,0.1)',
                borderTop: `2px solid ${meta.accent}`,
                borderRadius: '50%',
                marginBottom: '20px'
              }}
            />
            <div style={{
              fontFamily: '"JetBrains Mono", monospace', fontSize: '10px',
              color: 'rgba(255,255,255,0.5)', letterSpacing: '0.2em'
            }}>
              DECRYPTING ASSETS...
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ambient glow */}
      <motion.div
        animate={{ opacity: [0.2, 0.45, 0.2], scale: [1, 1.12, 1] }}
        transition={{ repeat: Infinity, duration: 4, ease: 'easeInOut' }}
        style={{
          position: 'absolute', width: 'min(600px, 150vw)', height: 'min(600px, 150vw)', borderRadius: '50%',
          background: isBombshell 
            ? 'radial-gradient(ellipse, rgba(255,20,147,0.35), rgba(139,0,139,0.15), transparent 70%)'
            : `radial-gradient(ellipse, ${meta.accent}25, transparent 70%)`,
          filter: 'blur(80px)', pointerEvents: 'none',
        }}
      />

      {/* ── BOMBSHELL AMBIENT GLAMOUR PARTICLES ── */}
      {isBombshell && (
        <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 15, overflow: 'hidden' }}>
          {Array.from({ length: 22 }).map((_, i) => (
            <motion.div
              key={`petal-${i}`}
              initial={{
                x: `${(i * 17) % 100}vw`,
                y: '-20px',
                opacity: 0,
                rotate: 0,
                scale: 0.6 + ((i % 5) * 0.15),
              }}
              animate={{
                y: '110vh',
                x: `${((i * 17) % 100) + Math.sin(i) * 15}vw`,
                opacity: [0, 0.7, 0.7, 0],
                rotate: [0, 180, 360],
              }}
              transition={{
                duration: 5.5 + (i % 6) * 1.5,
                repeat: Infinity,
                delay: (i * 0.3) % 4,
                ease: 'linear',
              }}
              style={{
                position: 'absolute',
                width: i % 2 === 0 ? '7px' : '4px',
                height: i % 2 === 0 ? '11px' : '4px',
                borderRadius: i % 2 === 0 ? '50% 0 50% 50%' : '50%',
                background: i % 3 === 0 
                  ? 'radial-gradient(circle, #ff69b4, #ff1493)' 
                  : i % 3 === 1 
                  ? 'radial-gradient(circle, #ffffff, #ff69b4)' 
                  : 'radial-gradient(circle, #ff1493, #79003e)',
                filter: `blur(${i % 2 === 0 ? 0.5 : 1}px) drop-shadow(0 0 6px #ff1493)`,
              }}
            />
          ))}
        </div>
      )}

      {/* ── PACK SHELL ────────────────────────────────────────────
          popLayout: the fading pack leaves the flow, so the cards don't jump up when it unmounts */}
      <AnimatePresence mode="popLayout">
        {showPack && (
          <motion.div
            key="pack-wrapper"
            ref={packRef}
            data-testid="pack-slash-target"
            className={packDesignStyle === 'cyber_cartridge' ? undefined : 'fp-opener'}
            role="button"
            tabIndex={phase === 'idle' ? 0 : -1}
            aria-label="Slash across the pack to rip it open"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); autoSlash(); }
            }}
            // Idle float
            animate={
              phase === 'idle'
                ? { y: [-4, 4, -4], rotate: [-1, 1, -1], scale: 1 }
                : phase === 'grip'
                ? { y: 0, rotate: 0, scale: 0.985, x: 0 }
                : phase === 'tension'
                ? { y: 0, rotate: 0, scale: 0.975, x: [0, -1.5, 1.5, -1, 1, 0] }
                : phase === 'tearing'
                ? { y: 0, rotate: 0, scale: 0.97, x: 0 }
                : phase === 'snap'
                ? { y: 0, rotate: 0, scale: 1.05 }
                : {}
            }
            transition={
              phase === 'idle'
                ? { duration: 4, repeat: Infinity, ease: 'easeInOut' }
                : phase === 'grip'
                ? { duration: 0.15, ease: 'easeOut' }
                : phase === 'tension'
                ? { duration: 0.35, repeat: Infinity, ease: 'easeInOut' }
                : { duration: 0.12 }
            }
            exit={{ opacity: 0, scale: 0.8 }}
            style={{
              position: 'relative', flexShrink: 0,
              // The cyber cartridge is laid out in fixed pixels; foil packs scale (.fp-opener)
              ...(packDesignStyle === 'cyber_cartridge' ? { width: '220px', height: '300px' } : {}),
              perspective: '800px', outline: 'none', zIndex: 20,
            }}
          >
            <PackShell meta={activeMeta} phase={phase} sampleCard={cards?.[0]?.card} cut={cut} />
            <AnimatePresence>
              {phase === 'idle' && <SlashGuide key={`guide-${slashNudge}`} tearY={tearY} accent={meta.accent} nudge={slashNudge > 0} />}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── TAP PROMPT ──────────────────────────────────────────── */}
      <AnimatePresence>
        {phase === 'idle' && (
          <motion.div
            key="prompt"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.4, delay: 0.3 }}
            style={{ textAlign: 'center', pointerEvents: 'none', marginTop: '24px' }}
          >
            <motion.p
              key={`prompt-${slashNudge}`}
              animate={slashNudge > 0 ? { opacity: [1, 0.4, 1, 0.4, 1], x: [0, -6, 6, -4, 4, 0] } : { opacity: [0.4, 1, 0.4] }}
              transition={slashNudge > 0 ? { duration: 0.5 } : { repeat: Infinity, duration: 2, ease: 'easeInOut' }}
              style={{
                fontFamily: '"JetBrains Mono", monospace', fontSize: '11px',
                fontWeight: 700, letterSpacing: '0.35em', textTransform: 'uppercase',
                color: meta.accent,
              }}
            >
              SWIPE ACROSS TO RIP
            </motion.p>
            <p style={{
              fontFamily: '"JetBrains Mono", monospace', fontSize: '9px',
              letterSpacing: '0.15em', marginTop: '6px', opacity: 0.25,
              color: '#fff', textTransform: 'uppercase',
            }}>
              {meta.cardCount} card{meta.cardCount > 1 ? 's' : ''} inside
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── TIER REVEAL FX (back: under cards) ─────────────────── */}
      <RarityRevealFX reveal={phase === 'flipping' ? tierReveal : null} layer="back" zIndex={55} />

      {/* ── CARD STACK ──────────────────────────────────────────── */}
      <AnimatePresence>
        {showCards && (
          <motion.div
            key="card-stack"
            initial={{ opacity: 0, y: 10 }}
            animate={{
              opacity: 1,
              y: phase === 'rise' ? -20 : 0,
              rotateX: phase === 'rise' ? 10 : 0,
            }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            style={{
              display: 'flex',
              alignItems: 'center', justifyContent: 'center',
              gap: phase === 'layout' || phase === 'inspect' ? '0px' : '0px',
              perspective: '1200px',
              position: 'relative',
              zIndex: 60, // above the FXLayer dim (50) + back reveal FX (55)
              minHeight: '340px',
              width: '100%',
            }}
          >
            {/* Near-miss gold flash */}
            <AnimatePresence>
              {nearMissFlash && (
                <motion.div
                  key="near-miss"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: [0, 0.8, 0] }}
                  transition={{ duration: 0.12 }}
                  style={{
                    position: 'fixed', inset: 0, zIndex: 200,
                    background: 'radial-gradient(circle, rgba(255,215,0,0.4), transparent 70%)',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </AnimatePresence>

            {/* Dim overlay behind expanded card (internal to stacking context) */}
            <AnimatePresence>
              {expandedIndex !== null && (phase === 'layout' || phase === 'inspect') && (
                <motion.div
                  key="expand-dim"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 0.7 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setExpandedIndex(null)}
                  style={{
                    position: 'fixed', inset: 0,
                    background: '#000', zIndex: 210, // Above normal cards (0-200), below expanded (250)
                    cursor: 'pointer',
                  }}
                />
              )}
            </AnimatePresence>

            {cards.map((owned, i) => {
              const rarity = owned.card.rarity as Rarity;
              const rarityColor = RARITY_CONFIG[rarity]?.color || '#fff';
              const isRevealed = flippedCards.has(i);
              const isCurrentFlip = flipIndex === i;
              const isRare = isRareOrHigher(rarity);
              const isInLayout = phase === 'layout' || phase === 'inspect';
              const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;

              let targetX = 0;
              let targetY = i * 2; // Default stack offset
              let targetRotate = 0;
              let baseScale = 1;

              if (isInLayout) {
                // Determine max columns based on screen size and pack size
                const maxCols = isMobile ? Math.min(3, cards.length) : (cards.length > 5 ? 5 : cards.length);
                
                // Calculate grid indices
                const row = Math.floor(i / maxCols);
                const col = i % maxCols;

                // Center the specific row if it's the last row and not completely full
                const cardsInRow = Math.min(maxCols, cards.length - row * maxCols);
                const rowCenter = (cardsInRow - 1) / 2;

                // Vertically center the entire block
                const totalRows = Math.ceil(cards.length / maxCols);
                const verticalCenterOffset = (totalRows - 1) / 2;

                // Optimal scaling for large packs
                baseScale = cards.length === 1
                  ? (isMobile ? 0.95 : 1) // a single pull stays hero-sized instead of shrinking away
                  : isMobile
                    ? (cards.length > 6 ? 0.35 : 0.45)
                    : (cards.length > 5 ? 0.5 : 0.7);

                const stepX = isMobile 
                  ? (cards.length > 6 ? 85 : 120)
                  : (cards.length > 5 ? 130 : 170);
                  
                const stepY = isMobile 
                  ? (cards.length > 6 ? 120 : 160)
                  : (cards.length > 5 ? 180 : 230);

                targetX = (col - rowCenter) * stepX;
                targetY = (row - verticalCenterOffset) * stepY;
                
                // Slight organic rotation fan for each card in the row
                targetRotate = (col - rowCenter) * (isMobile ? 1.5 : 2.5);

                // If expanded or hovered
                if (expandedIndex === i) {
                  targetX = 0;
                  targetY = 0;
                  targetRotate = 0; // Straighten when inspecting
                  baseScale = isMobile ? 1.2 : 1.8;
                } else if (inspectIndex === i) {
                  targetY -= isMobile ? 10 : 20; // Raise slightly
                  baseScale *= 1.05; // Very slight scale on hover
                  targetRotate *= 0.9; // Lessen rotation slightly
                }
              }

              // Reveal pause glow intensity based on rarity
              const glowIntensity = phase === 'pause'
                ? (rarity === 'mythic' ? 0.8 : rarity === 'legendary' ? 0.5 : rarity === 'rare' ? 0.35 : 0.15)
                : 0;

              // Inspection tilt
              const isInspecting = expandedIndex === i || inspectIndex === i;
              const activeReveal = isCurrentFlip && phase === 'flipping' ? tierReveal : null;
              const chargeJitter = activeReveal?.stage === 'charge' && activeReveal.profile.tier >= 2
                ? activeReveal.profile.tier * 0.8 : 0;
              // Camera push: a slow dolly-in through the charge, a short inhale
              // right before the turn, then an overshoot pop on impact.
              const cs = activeReveal?.profile.cardScale ?? 1;
              const revealScale = !activeReveal
                ? null
                : activeReveal.stage === 'charge'
                  ? { scale: [1, cs, cs * 0.95], t: { duration: activeReveal.profile.chargeMs / 1000, times: [0, 0.86, 1], ease: [[0.45, 0, 0.8, 0.5], [0.4, 0, 0.6, 1]] } }
                  : activeReveal.stage === 'impact'
                    ? { scale: [cs * 0.95, cs * (1.04 + activeReveal.profile.tier * 0.012), cs], t: { duration: 0.55, times: [0, 0.3, 1], ease: [[0.2, 0.9, 0.3, 1], [0.4, 0, 0.3, 1]] } }
                    : null;
              const tiltX = isInspecting ? mousePos.y * (isMobile ? 0 : 12) : 0;
              const tiltY = isInspecting ? mousePos.x * (isMobile ? 0 : 12) : 0;

              return (
                <motion.div
                  key={owned.id}
                  onClick={() => handleCardClick(i)}
                  animate={{
                    x: targetX,
                    y: targetY + (activeReveal?.profile.levitate && activeReveal.stage !== 'afterglow' ? -18 : 0),
                    rotate: targetRotate,
                    rotateX: tiltX,
                    rotateY: tiltY,
                    scale: revealScale ? revealScale.scale : activeReveal ? cs : baseScale,
                    opacity: (!isRevealed && phase === 'flipping' && i > flipIndex) ? 0.6 : 1,
                  }}
                  transition={{
                    type: 'spring', stiffness: 300, damping: 25,
                    ...(isInLayout ? { delay: i * 0.06 } : {}),
                    ...(revealScale ? { scale: { type: 'tween', ...revealScale.t } } : {}),
                  }}
                  style={{
                    position: 'absolute',
                    width: '220px',
                    zIndex: expandedIndex === i ? 250 : (inspectIndex === i ? 200 : (isCurrentFlip ? 50 : i)),
                    cursor: isInLayout ? 'pointer' : 'default',
                    transformStyle: 'preserve-3d',
                  }}
                  onMouseEnter={() => handleCardHover(i)}
                  onMouseLeave={() => handleCardHover(null)}
                >
                  {/* Rarity glow under card during pause */}
                  {phase === 'pause' && (
                    <motion.div
                      animate={{ opacity: [glowIntensity * 0.5, glowIntensity, glowIntensity * 0.5] }}
                      transition={{ repeat: Infinity, duration: 1.5 }}
                      style={{
                        position: 'absolute', inset: '-16px', borderRadius: '16px',
                        background: `radial-gradient(ellipse, ${rarityColor}40, transparent 70%)`,
                        filter: 'blur(12px)', pointerEvents: 'none', zIndex: -1,
                      }}
                    />
                  )}

                  {/* Card shake during pause */}
                  <motion.div
                    animate={phase === 'pause'
                      ? { x: [-1, 1, -1] }
                      : chargeJitter > 0
                        ? { x: [-chargeJitter, chargeJitter, -chargeJitter * 0.5, chargeJitter * 0.5, 0], rotate: [0, -0.6, 0.6, 0] }
                        : { x: 0, rotate: 0 }}
                    transition={phase === 'pause'
                      ? { repeat: Infinity, duration: 0.3 }
                      : chargeJitter > 0
                        ? { repeat: Infinity, duration: Math.max(0.12, 0.3 - chargeJitter * 0.03) }
                        : { duration: 0.15 }}
                  >
                        {/* Foil shimmer for rare+ */}
                        {isRare && isRevealed && (
                          <div style={{
                            position: 'absolute', inset: 0, borderRadius: '12px', zIndex: 10,
                            pointerEvents: 'none', overflow: 'hidden',
                            mixBlendMode: 'overlay',
                          }}>
                            <div style={{
                              position: 'absolute', inset: '-100%',
                              background: 'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0) 40%, rgba(255,255,255,0.4) 50%, rgba(255,255,255,0) 60%, transparent 100%)',
                              animation: 'cine-shimmer 2.5s cubic-bezier(0.4, 0, 0.2, 1) infinite',
                              willChange: 'transform',
                              transform: 'translateZ(0)',
                            }} />
                          </div>
                        )}

                        {isBonusIndex(i) && isRevealed && (
                          <motion.div
                            initial={{ scale: 2, opacity: 0, rotate: -20 }}
                            animate={{ scale: 1, opacity: 1, rotate: 10 }}
                            transition={{ type: 'spring', stiffness: 500, damping: 18 }}
                            style={{
                              position: 'absolute', top: -12, right: -14, zIndex: 30,
                              background: '#fff', color: '#FF1493', border: '2px solid #FF1493',
                              fontFamily: 'Impact, "Arial Black", sans-serif', fontSize: 14, letterSpacing: '0.08em',
                              padding: '2px 8px', boxShadow: '3px 3px 0 #FF1493', pointerEvents: 'none',
                            }}
                          >
                            +1 BONUS
                          </motion.div>
                        )}
                        {isBonusIndex(i) && isRevealed && (
                          <motion.div
                            animate={{ opacity: [0.45, 0.9, 0.45] }}
                            transition={{ repeat: Infinity, duration: 1.8 }}
                            style={{
                              position: 'absolute', inset: '-10px', borderRadius: '18px', zIndex: -1,
                              background: 'radial-gradient(ellipse, rgba(255,20,147,0.55), transparent 70%)',
                              filter: 'blur(10px)', pointerEvents: 'none',
                            }}
                          />
                        )}
                        {activeReveal && activeReveal.profile.tier >= 1 && (
                          <CardRimLight key={`rim-${activeReveal.id}`} stage={activeReveal.stage} profile={activeReveal.profile} />
                        )}
                        <Card 
                            card={owned.card}
                            edition={owned.edition}
                            interactive={true} 
                            showAudio={false} 
                            isDailyOrigin={owned.source === 'daily_claim' || owned.source === 'pack_miss_out'} 
                            ultraReward={owned.ultraReward} 
                            isRevealed={isRevealed}
                            isEcho={owned.isEcho}
                            echoGeneration={owned.echoGeneration}
                        />
                        {isRevealed && !activeReveal?.profile.title && (
                          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} style={{ marginTop: '8px', textAlign: 'center' }}>
                            <RarityBadge rarity={rarity} size="sm" />
                          </motion.div>
                        )}
                  </motion.div>
                </motion.div>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── TIER REVEAL FX (front: over cards) ─────────────────── */}
      <RarityRevealFX reveal={phase === 'flipping' ? tierReveal : null} layer="front" zIndex={155} shakeTargetRef={containerRef} />

      {/* Ultra reward crackling overlay */}
      <AnimatePresence>
        {ultraTriggered && (
          <motion.div
            key="ultra"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 0.7, 1, 0] }}
            transition={{ duration: 0.6 }}
            style={{
              position: 'fixed', inset: 0, zIndex: 250, pointerEvents: 'none',
              background: 'radial-gradient(circle, rgba(255,215,0,0.3), rgba(255,100,0,0.15), transparent 70%)',
            }}
          >
            {/* Gold fracture lines */}
            {Array.from({ length: 8 }).map((_, i) => (
              <motion.div
                key={i}
                initial={{ scaleX: 0, opacity: 0 }}
                animate={{ scaleX: 1, opacity: [0, 1, 0] }}
                transition={{ duration: 0.4, delay: i * 0.05 }}
                style={{
                  position: 'absolute',
                  top: `${30 + Math.random() * 40}%`,
                  left: `${20 + Math.random() * 60}%`,
                  width: `${40 + Math.random() * 80}px`,
                  height: '2px',
                  background: 'linear-gradient(90deg, transparent, #ffd700, transparent)',
                  transform: `rotate(${Math.random() * 360}deg)`,
                  transformOrigin: 'left center',
                  filter: 'blur(0.5px)',
                }}
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Flip counter + Fast Reveal Button */}
      <AnimatePresence>
        {phase === 'flipping' && (
          <motion.div
            key="flipping-hud"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            style={{
              position: 'fixed',
              bottom: 'calc(var(--fc-safe-area-bottom, 0px) + env(safe-area-inset-bottom, 0px) + 3.5rem)',
              left: 0, right: 0,
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px',
              zIndex: 350,
            }}
          >
            {flipIndex >= 0 && (
              <div
                style={{
                  fontFamily: '"JetBrains Mono", monospace', fontSize: '11px',
                  fontWeight: 800, letterSpacing: '0.3em', textTransform: 'uppercase',
                  color: isBombshell ? '#FF1493' : 'rgba(255,255,255,0.45)',
                  textShadow: isBombshell ? '0 0 10px #FF1493' : 'none',
                  // The tier title lands in this strip, so the counter steps aside for it
                  opacity: tierReveal?.profile.title && tierReveal.stage !== 'charge' ? 0 : 1,
                  transition: 'opacity 0.15s ease',
                }}
              >
                CARD {flipIndex + 1} / {cards.length}
              </div>
            )}
            {cards.length > 1 && (
              <motion.button
                onClick={handleFastReveal}
                whileHover={{ scale: 1.06 }}
                whileTap={{ scale: 0.94 }}
                style={{
                  minHeight: '44px',
                  padding: '10px 22px',
                  background: 'rgba(5,4,2,0.85)',
                  border: `1.5px solid ${isBombshell ? '#FF1493' : 'rgba(255,255,255,0.3)'}`,
                  color: '#fff',
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '11px',
                  fontWeight: 900,
                  letterSpacing: '0.15em',
                  cursor: 'pointer',
                  backdropFilter: 'blur(10px)',
                  boxShadow: isBombshell ? '0 0 18px rgba(255,20,147,0.4)' : '0 4px 14px rgba(0,0,0,0.5)',
                  clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                }}
              >
                [ ⚡ FLIP ALL ]
              </motion.button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Continue Button & Actions */}
      <AnimatePresence>
        {(phase === 'layout' || phase === 'inspect') && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.8 }}
            style={{
              position: 'fixed',
              bottom: 'calc(var(--fc-safe-area-bottom, 0px) + env(safe-area-inset-bottom, 0px) + 2.5rem)',
              left: 0, right: 0,
              display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center',
              gap: '10px', zIndex: 300,
              padding: '0 16px', pointerEvents: 'auto',
            }}
          >
            {onBuyAnother && (
              <motion.button
                onClick={onBuyAnother}
                disabled={isRepurchasing}
                style={{
                  minHeight: '46px',
                  padding: '10px 20px',
                  background: `${meta.accent}18`,
                  color: '#fff',
                  fontFamily: '"JetBrains Mono", monospace', fontWeight: 900,
                  letterSpacing: '0.1em', textTransform: 'uppercase', fontSize: '11px',
                  border: `1px solid ${meta.accent}40`,
                  cursor: isRepurchasing ? 'default' : 'pointer',
                  opacity: isRepurchasing ? 0.5 : 1,
                  backdropFilter: 'blur(10px)',
                  boxShadow: `0 4px 16px ${meta.accent}20`,
                  clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                }}
                whileHover={!isRepurchasing ? { scale: 1.05 } : {}}
                whileTap={!isRepurchasing ? { scale: 0.98 } : {}}
              >
                {isRepurchasing ? 'RIPPING...' : 'RIP ANOTHER'}
              </motion.button>
            )}

            {/* Cast Pull */}
            <motion.button
              onClick={handleCastPull}
              style={{
                minHeight: '46px',
                padding: '10px 18px',
                background: 'rgba(138, 99, 210, 0.18)',
                color: '#C4A7E7',
                fontFamily: '"JetBrains Mono", monospace', fontWeight: 900,
                letterSpacing: '0.12em', textTransform: 'uppercase', fontSize: '11px',
                border: '1px solid rgba(138, 99, 210, 0.5)',
                cursor: 'pointer',
                backdropFilter: 'blur(10px)',
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                boxShadow: '0 4px 20px rgba(138, 99, 210, 0.25)',
                clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
              }}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.98 }}
              title="Cast to Farcaster"
            >
              <Share2 size={13} />
              <span>CAST PULL</span>
            </motion.button>

            {/* Share Pull */}
            <motion.button
              onClick={handleSharePull}
              style={{
                minHeight: '46px',
                padding: '10px 18px',
                background: shareCopied ? 'rgba(16, 185, 129, 0.2)' : 'rgba(0, 240, 255, 0.15)',
                color: shareCopied ? '#10b981' : '#00f0ff',
                fontFamily: '"JetBrains Mono", monospace', fontWeight: 900,
                letterSpacing: '0.12em', textTransform: 'uppercase', fontSize: '11px',
                border: shareCopied ? '1px solid #10b981' : '1px solid rgba(0, 240, 255, 0.5)',
                cursor: 'pointer',
                backdropFilter: 'blur(10px)',
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                boxShadow: shareCopied ? '0 4px 20px rgba(16, 185, 129, 0.3)' : '0 4px 20px rgba(0, 240, 255, 0.2)',
                clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
              }}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.98 }}
              title="Share or copy link"
            >
              {shareCopied ? (
                <>
                  <Check size={13} />
                  <span>COPIED!</span>
                </>
              ) : (
                <>
                  <Sparkles size={13} />
                  <span>SHARE PULL</span>
                </>
              )}
            </motion.button>

            {/* Fragment Decrypter */}
            <motion.button
              onClick={handleStartDecrypter}
              style={{
                minHeight: '46px',
                padding: '10px 22px',
                background: 'linear-gradient(135deg, #00f0ff, #7000ff)',
                color: '#fff',
                fontFamily: '"JetBrains Mono", monospace', fontWeight: 900,
                letterSpacing: '0.15em', textTransform: 'uppercase', fontSize: '11px',
                border: 'none',
                cursor: 'pointer',
                boxShadow: '0 8px 32px rgba(0,240,255,0.25)',
                clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
              }}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.98 }}
            >
              {hasDecryptedFragments ? '[ VIEW FRAGMENTS ]' : '[ DECRYPT FRAGMENTS ]'}
            </motion.button>

            {/* Complete / Return */}
            {hasDecryptedFragments && (
              <motion.button
                onClick={onComplete}
                style={{
                  minHeight: '46px',
                  padding: '10px 20px',
                  background: 'linear-gradient(135deg, #ffd700, #ffaa00)',
                  color: '#000',
                  fontFamily: '"JetBrains Mono", monospace', fontWeight: 900,
                  letterSpacing: '0.12em', textTransform: 'uppercase', fontSize: '11px',
                  border: 'none',
                  cursor: 'pointer',
                  boxShadow: '0 4px 16px rgba(255,215,0,0.3)',
                  clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                }}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.98 }}
              >
                [ COMPLETE ]
              </motion.button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── BONUS BOMBSHELL OVERLAY ───────────────────────────────── */}
      <AnimatePresence>
        {bonusRevealCard && (
          <BombshellBonusReveal
            key={bonusRevealCard.id}
            card={bonusRevealCard}
            onDone={() => {
              if (bonusResolveRef.current) {
                bonusResolveRef.current();
                bonusResolveRef.current = null;
              } else {
                setBonusRevealCard(null);
              }
            }}
          />
        )}
      </AnimatePresence>

      {/* ── FIRST-TIME SONG UNLOCK ─────────────────────────────────── */}
      <AnimatePresence>
        {firstUnlockCard && (
          <SongUnlockReveal
            key={firstUnlockCard.id}
            owned={firstUnlockCard}
            onContinue={() => {
              if (unlockResolveRef.current) {
                unlockResolveRef.current();
                unlockResolveRef.current = null;
              }
            }}
          />
        )}
      </AnimatePresence>

      {/* ── NEURAL FRAGMENT DECRYPTOR OVERLAY ───────────────────────── */}
      <AnimatePresence>
        {showFragmentDecrypter && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 900,
              background: '#050402',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '24px',
            }}
          >
            {/* Scanlines overlay */}
            <div style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              zIndex: 10,
              background: 'repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0, 0, 0, 0.15) 2px, rgba(0, 0, 0, 0.15) 4px)'
            }} />

            {/* Top-right close button */}
            <button
              onClick={() => {
                setShowFragmentDecrypter(false);
                if (!hasDecryptedFragments) {
                  setDecrypterPhase('idle');
                }
              }}
              style={{
                position: 'absolute',
                top: '20px',
                right: '20px',
                zIndex: 100,
                background: 'rgba(0,0,0,0.6)',
                border: '1px solid rgba(255,255,255,0.2)',
                color: '#fff',
                width: '36px',
                height: '36px',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                fontFamily: 'monospace',
                fontSize: '14px',
                backdropFilter: 'blur(8px)',
              }}
              title="Close Decryptor"
            >
              ✕
            </button>

            {/* Neon ambient glow */}
            <motion.div
              animate={{ opacity: [0.2, 0.4, 0.2], scale: [1, 1.15, 1] }}
              transition={{ repeat: Infinity, duration: 4.5, ease: 'easeInOut' }}
              style={{
                position: 'absolute', width: '600px', height: '600px', borderRadius: '50%',
                background: 'radial-gradient(circle, #00f0ff20, #7000ff10, transparent 70%)',
                filter: 'blur(100px)', pointerEvents: 'none',
              }}
            />

            {/* Canvas Layer for Shards */}
            <canvas
              ref={canvasRef}
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 85,
                pointerEvents: 'none',
              }}
            />

            {/* Closed/Shaking Bag Phase */}
            {(decrypterPhase === 'idle' || decrypterPhase === 'shaking') && (
              <div className="flex flex-col items-center gap-8 z-20 select-none">
                {/* Cyberpunk Header */}
                <div className="text-center space-y-2">
                  <div style={{
                    fontFamily: '"JetBrains Mono", monospace', fontSize: '10px',
                    fontWeight: 900, color: '#ffb800', letterSpacing: '0.4em',
                    textShadow: '0 0 10px rgba(255,184,0,0.4)', textTransform: 'uppercase',
                  }}>
                    [ NEURAL DECRYPTOR BAG v2.0 ]
                  </div>
                  <div style={{
                    fontFamily: '"JetBrains Mono", monospace', fontSize: '8px',
                    color: 'rgba(255,255,255,0.4)', letterSpacing: '0.15em',
                    textTransform: 'uppercase',
                  }}>
                    ESTABLISHING DENSITY CORRELATION DATA
                  </div>
                </div>

                {/* Glowing Pouch Pushing / Shaking */}
                <motion.div
                  onClick={handleDecryptPodTap}
                  animate={
                    decrypterPhase === 'shaking'
                      ? {
                          x: [0, -8, 8, -6, 6, -3, 3, 0],
                          y: [0, 4, -4, 3, -3, 1, -1, 0],
                          scale: [1, 1.15, 1.25, 1.2, 1.3, 1.25, 1.35, 1.25],
                          rotate: [0, -4, 4, -3, 3, -1, 1, 0],
                        }
                      : {
                          y: [0, -10, 0],
                          scale: [1, 1.04, 1],
                        }
                  }
                  transition={
                    decrypterPhase === 'shaking'
                      ? { duration: 0.8, ease: 'easeInOut' }
                      : { repeat: Infinity, duration: 3, ease: 'easeInOut' }
                  }
                  style={{
                    width: '160px', height: '160px',
                    position: 'relative',
                    cursor: 'pointer',
                  }}
                  className="filter drop-shadow-[0_0_35px_rgba(255,184,0,0.4)]"
                >
                  {/* Premium Vector SVG Cyber Pouch */}
                  <svg viewBox="0 0 120 120" className="w-full h-full">
                    <defs>
                      <linearGradient id="bagGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#1a1200" />
                        <stop offset="50%" stopColor="#0a0700" />
                        <stop offset="100%" stopColor="#251a02" />
                      </linearGradient>
                      <linearGradient id="neonTrim" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="#ffb800" />
                        <stop offset="50%" stopColor="#ff5500" />
                        <stop offset="100%" stopColor="#ffb800" />
                      </linearGradient>
                    </defs>

                    {/* Draw string ties */}
                    <path d="M 50,22 Q 60,35 70,22 M 45,20 L 35,15 M 75,20 L 85,15" stroke="#ffb800" strokeWidth="2.5" fill="none" strokeLinecap="round" />

                    {/* Hexagonal Bag body */}
                    <path
                      d="M 60,18 L 92,38 L 98,82 L 60,108 L 22,82 L 28,38 Z"
                      fill="url(#bagGrad)"
                      stroke="url(#neonTrim)"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                    />

                    {/* Futuristic detailing panels */}
                    <path d="M 34,42 L 54,34 L 54,92 L 28,78 Z" fill="#ffffff" fillOpacity="0.03" />
                    <path d="M 86,42 L 66,34 L 66,92 L 92,78 Z" fill="#ffffff" fillOpacity="0.03" />

                    {/* Matrix circuit lines */}
                    <path d="M 30,55 L 42,50 L 42,75" stroke="#ffb800" strokeWidth="1.5" strokeOpacity="0.4" fill="none" />
                    <path d="M 90,55 L 78,50 L 78,75" stroke="#ffb800" strokeWidth="1.5" strokeOpacity="0.4" fill="none" />

                    {/* central power core padlock */}
                    <circle cx="60" cy="62" r="14" fill="#111" stroke="#ffb800" strokeWidth="2" />
                    
                    {/* Glow Core */}
                    <circle cx="60" cy="62" r="8" fill="#ffb800" className="animate-pulse" />

                    {/* Lock icon grid */}
                    <path d="M 56,60 L 64,60 M 60,56 L 60,68" stroke="#000" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </motion.div>

                {/* Tap Prompt */}
                <div className="text-center space-y-2 pointer-events-none">
                  <motion.p
                    animate={{ opacity: [0.4, 1, 0.4] }}
                    transition={{ repeat: Infinity, duration: 1.8, ease: 'easeInOut' }}
                    style={{
                      fontFamily: '"JetBrains Mono", monospace', fontSize: '11px',
                      fontWeight: 900, letterSpacing: '0.3em', textTransform: 'uppercase',
                      color: '#ffb800',
                    }}
                  >
                    {decrypterPhase === 'shaking' ? '✦ DECRYPTING TRANSMISSION ✦' : '✦ CLICK BAG TO DECRYPT ✦'}
                  </motion.p>
                  <p style={{
                    fontFamily: '"JetBrains Mono", monospace', fontSize: '8px',
                    letterSpacing: '0.12em', opacity: 0.3, color: '#fff',
                  }}>
                    EXTRACTS {accumulatedCards.map(c => {
                      const rarity = c.card.rarity;
                      return rarity === 'common' ? 2 : rarity === 'uncommon' ? 3 : rarity === 'rare' ? 5 : 10;
                    }).reduce((a, b) => a + b, 0)} TOTAL FRAGMENTS
                  </p>
                </div>
              </div>
            )}

            {decrypterPhase === 'bursting' && (
              <motion.div
                key="burst-core"
                initial={{ scale: 0 }}
                animate={{ scale: [1, 2.5, 2], opacity: [0.8, 1, 0] }}
                transition={{ duration: 0.8 }}
                style={{
                  position: 'absolute',
                  width: '120px',
                  height: '120px',
                  borderRadius: '50%',
                  background: '#ffb800',
                  filter: 'blur(20px)',
                  pointerEvents: 'none',
                  zIndex: 20,
                }}
              />
            )}

            {/* Full Screen White Flash Overlay */}
            <AnimatePresence>
              {decrypterPhase === 'bursting' && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: [0, 0.95, 0] }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.4 }}
                  style={{
                    position: 'fixed', inset: 0, zIndex: 1000,
                    background: '#ffb800',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </AnimatePresence>

            {decrypterPhase === 'revealed' && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                className="w-full max-w-lg flex flex-col items-center gap-6 z-20"
              >
                {/* Title */}
                <div className="text-center space-y-1.5">
                  <h3 style={{
                    fontFamily: '"Impact", "Arial Black", sans-serif',
                    fontSize: '28px', color: '#fff', textTransform: 'uppercase',
                    letterSpacing: '0.05em', transform: 'scaleY(1.15)',
                    textShadow: '0 0 20px rgba(0,240,255,0.4)', margin: 0
                  }}>
                    FRAGMENTS EXTRACTED
                  </h3>
                  <p style={{
                    fontFamily: '"JetBrains Mono", monospace', fontSize: '9px',
                    color: 'rgba(255,255,255,0.4)', letterSpacing: '0.15em',
                    textTransform: 'uppercase'
                  }}>
                    Integrations synced to local cache
                  </p>
                </div>

                {/* Rewards Grid */}
                <div className="w-full space-y-4 max-h-[50vh] overflow-y-auto pr-1" style={{ scrollbarWidth: 'thin' }}>
                  {fragmentRewards.map((rew, index) => {
                    const rarityColor = RARITY_CONFIG[rew.rarity]?.color || '#fff';
                    return (
                      <motion.div
                        key={`${rew.cardId}-${index}`}
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: index * 0.15 }}
                        className="flex items-center gap-4 border-2 border-black p-3.5 relative overflow-hidden"
                        style={{
                          background: '#0d0d0d',
                          boxShadow: '4px 4px 0 #000',
                          border: `1.5px solid ${rarityColor}35`,
                        }}
                      >
                        <FragmentRewardImgItem
                          coverUrl={rew.coverArt}
                          rarity={rew.rarity}
                          title={rew.title}
                        />

                        {/* Song Details & Progress */}
                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="flex justify-between items-start gap-2">
                            <div className="min-w-0">
                              <div
                                className="font-black truncate leading-tight text-sm uppercase"
                                style={{ fontFamily: '"Impact", "Arial Black", sans-serif', color: '#fff' }}
                              >
                                {rew.title}
                              </div>
                              <div className="text-[9px] font-mono opacity-50 truncate uppercase tracking-wider">
                                by {rew.artist}
                              </div>
                            </div>
                            
                            <div className="flex-shrink-0 text-right">
                              <span
                                className="text-xs font-black italic tracking-tight font-mono"
                                style={{ color: '#00f0ff' }}
                              >
                                +{rew.added} FRAGS
                              </span>
                            </div>
                          </div>

                          {/* Progress Bar Container */}
                          <div className="space-y-1">
                            <div className="flex justify-between items-center text-[8px] font-mono">
                              <span style={{ color: rarityColor }} className="uppercase font-bold tracking-widest">
                                {rew.rarity}
                              </span>
                              <span style={{ color: '#fff' }} className="font-bold">
                                {rew.newTotal} / 10 FRAGMENTS
                              </span>
                            </div>
                            
                            <div className="h-2 w-full bg-black/80 rounded-full overflow-hidden border border-white/5 relative">
                              {/* Old Total Bar */}
                              <div
                                className="absolute left-0 top-0 bottom-0 rounded-full"
                                style={{
                                  width: `${(rew.oldTotal / 10) * 100}%`,
                                  background: 'rgba(255,255,255,0.15)',
                                }}
                              />
                              {/* Animated Added Bar */}
                              <motion.div
                                initial={{ width: `${(rew.oldTotal / 10) * 100}%` }}
                                animate={{ width: `${(rew.newTotal / 10) * 100}%` }}
                                transition={{ duration: 1.2, delay: index * 0.15 + 0.3, ease: 'easeOut' }}
                                className="absolute left-0 top-0 bottom-0 rounded-full"
                                style={{
                                  background: `linear-gradient(90deg, ${rarityColor}, #00f0ff)`,
                                  boxShadow: `0 0 8px ${rarityColor}`,
                                }}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Blinking unlocked notification banner */}
                        {rew.newTotal >= 10 && (
                          <motion.div
                            initial={{ opacity: 0, scale: 0.8 }}
                            animate={{ opacity: [0, 1, 0.4, 1], scale: 1 }}
                            transition={{ duration: 0.8, delay: index * 0.15 + 0.9 }}
                            className="absolute right-3 bottom-2 px-2 py-0.5 text-[8px] font-mono font-black rounded"
                            style={{
                              background: 'rgba(0, 240, 255, 0.15)',
                              border: '1px solid #00f0ff',
                              color: '#00f0ff',
                              boxShadow: '0 0 10px rgba(0, 240, 255, 0.3)',
                              letterSpacing: '0.15em',
                              textTransform: 'uppercase',
                            }}
                          >
                            UNLOCKED — AWARD PLAY
                          </motion.div>
                        )}
                      </motion.div>
                    );
                  })}
                </div>

                {/* Social Share & Cast Actions */}
                <div className="flex gap-2.5 w-full">
                  <motion.button
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: fragmentRewards.length * 0.15 + 1.0 }}
                    onClick={handleCastPull}
                    className="flex-1 py-2.5 rounded-lg text-[#C4A7E7] font-mono font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-all backdrop-blur-md"
                    style={{
                      background: 'rgba(138, 99, 210, 0.18)',
                      border: '1px solid rgba(138, 99, 210, 0.5)',
                      boxShadow: '0 2px 12px rgba(138, 99, 210, 0.2)',
                    }}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    title="Cast to Farcaster"
                  >
                    <Share2 size={13} className="text-[#C4A7E7]" />
                    <span>CAST PULL</span>
                  </motion.button>

                  <motion.button
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: fragmentRewards.length * 0.15 + 1.05 }}
                    onClick={handleSharePull}
                    className="flex-1 py-2.5 rounded-lg font-mono font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-all backdrop-blur-md"
                    style={{
                      background: shareCopied ? 'rgba(16, 185, 129, 0.2)' : 'rgba(0, 240, 255, 0.15)',
                      border: shareCopied ? '1px solid #10b981' : '1px solid rgba(0, 240, 255, 0.5)',
                      color: shareCopied ? '#10b981' : '#00f0ff',
                      boxShadow: shareCopied ? '0 2px 12px rgba(16, 185, 129, 0.3)' : '0 2px 12px rgba(0, 240, 255, 0.2)',
                    }}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    title="Share or copy link"
                  >
                    {shareCopied ? (
                      <>
                        <Check size={13} className="text-[#10b981]" />
                        <span>COPIED!</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} className="text-[#00f0ff]" />
                        <span>SHARE PULL</span>
                      </>
                    )}
                  </motion.button>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-col sm:flex-row gap-3 w-full">
                  <motion.button
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: fragmentRewards.length * 0.15 + 1.1 }}
                    onClick={() => {
                      setShowFragmentDecrypter(false);
                    }}
                    className="flex-1 py-3 text-xs font-black italic tracking-wider uppercase border-2 border-white/20 hover:border-white/40 cursor-pointer transition-all"
                    style={{
                      background: 'rgba(255,255,255,0.06)',
                      color: '#fff',
                      fontFamily: '"Impact", "Arial Black", sans-serif',
                      boxShadow: '2px 2px 0 #000',
                    }}
                  >
                    [ RETURN TO CARDS ]
                  </motion.button>

                  <motion.button
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: fragmentRewards.length * 0.15 + 1.2 }}
                    onClick={onComplete}
                    className="flex-1 py-3 text-sm font-black italic tracking-wider uppercase border-2 border-black drop-shadow-[0_0_20px_rgba(255,215,0,0.3)] cursor-pointer"
                    style={{
                      background: 'linear-gradient(135deg, #ffd700, #ffaa00)',
                      color: '#000',
                      fontFamily: '"Impact", "Arial Black", sans-serif',
                      transform: 'rotate(-0.5deg)',
                      boxShadow: '4px 4px 0 #000',
                    }}
                  >
                    {meta.category === 'daily_claim' || meta.redirectPath === '/tutorial' || meta.redirectPath?.startsWith('/play/') ? '[ START PIM GATEWAY ]' : '[ COMPLETE SYNC ]'}
                  </motion.button>
                </div>
              </motion.div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
