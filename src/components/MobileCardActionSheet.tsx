import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Play, Disc, Info, RotateCw, Flame, Share2, Sparkles
} from 'lucide-react';
import type { OwnedCard } from '../services/vaultService';
import { RARITY_CONFIG, getCardSupplyCap, type Rarity } from '../utils/rarity';
import { cardNumberText, copyLabel, isGen1Card } from '../lib/gen1';
import { useSmartCoverArt } from '../utils/rarityArtwork';
import RarityBadge from './RarityBadge';

interface MobileCardActionSheetProps {
  card: OwnedCard | null;
  isOpen: boolean;
  onClose: () => void;
  onOpenDetails: () => void;
  onPlayPim: () => void;
  onListen: () => void;
  onFlip?: () => void;
  onFuse?: () => void;
  canFuse?: boolean;
  onBurn?: () => void;
  canBurn?: boolean;
  count?: number;
}

export default function MobileCardActionSheet({
  card,
  isOpen,
  onClose,
  onOpenDetails,
  onPlayPim,
  onListen,
  onFlip,
  onFuse,
  canFuse = false,
  onBurn,
  canBurn = false,
  count = 1,
}: MobileCardActionSheetProps) {
  const { src: coverUrl, handleError: handleImgError } = useSmartCoverArt(
    card?.card.coverUrl,
    card?.card.rarity
  );

  if (!card) return null;

  const rarity = card.card.rarity as Rarity;
  const rc = RARITY_CONFIG[rarity] || RARITY_CONFIG.common;
  const supplyCap = getCardSupplyCap(card.card);

  const label = isGen1Card(card) ? cardNumberText(card) : `Day ${card.card.day}`;
  const shareUrl = window.location.origin + (isGen1Card(card) ? `/song/${card.cardId}` : `/hero/day-${card.card.day}`);
  const handleShare = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (navigator.share) {
      navigator.share({
        title: `${card.card.title} - PIM ${label}`,
        text: `Check out my ${label} card in PIM : th3v4ult!`,
        url: shareUrl,
      }).catch(() => {});
    } else {
      navigator.clipboard?.writeText?.(shareUrl);
      alert('Card link copied.');
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[120] flex flex-col justify-end md:hidden">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/80 backdrop-blur-md"
          />

          {/* Drawer Container */}
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            drag="y"
            dragConstraints={{ top: 0 }}
            dragElastic={0.2}
            onDragEnd={(_, info) => {
              if (info.offset.y > 100 || info.velocity.y > 500) {
                onClose();
              }
            }}
            className="relative z-10 w-full bg-[#0d0d12] border-t-2 border-white/20 rounded-t-3xl shadow-[0_-10px_40px_rgba(0,0,0,0.9)] overflow-hidden flex flex-col max-h-[88vh]"
            style={{
              paddingBottom: 'calc(var(--fc-safe-area-bottom, 0px) + env(safe-area-inset-bottom, 0px) + 2.5rem)',
            }}
          >
            {/* Grab Handle */}
            <div className="flex justify-center pt-3 pb-2">
              <div className="w-12 h-1.5 rounded-full bg-white/20" />
            </div>

            {/* Header: Card Profile */}
            <div className="px-5 py-3 flex items-center gap-4 border-b border-white/10 bg-white/[0.02]">
              {/* Thumbnail */}
              <div
                className="relative w-14 h-18 rounded-lg overflow-hidden shrink-0 border-2"
                style={{
                  borderColor: rc.color,
                  boxShadow: `0 0 15px ${rc.color}30`,
                }}
              >
                <img
                  src={coverUrl}
                  alt={card.card.title}
                  onError={handleImgError}
                  className="w-full h-full object-cover"
                />
                {count > 1 && (
                  <div className="absolute top-0.5 right-0.5 bg-black/90 text-yellow-400 text-[8px] font-mono font-black px-1 rounded">
                    x{count}
                  </div>
                )}
              </div>

              {/* Title & Stats */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="text-[10px] font-mono font-bold tracking-widest text-white/50">
                    {label.toUpperCase()}
                  </span>
                  <RarityBadge rarity={rarity} size="sm" />
                </div>
                <h3 className="text-base font-black text-white truncate tracking-tight">
                  {card.card.title}
                </h3>
                <div className="flex items-center gap-2 mt-1 text-[10px] font-mono text-white/60">
                  <span>ED. {copyLabel(card.card, card.edition, supplyCap)}</span>
                  <span>•</span>
                  <span>{card.card.tempo ? `${Math.round(card.card.tempo)} BPM` : 'New song'}</span>
                  {card.proof && (
                    <>
                      <span>•</span>
                      <span className="text-purple-400 font-bold">1/1 PROOF</span>
                    </>
                  )}
                </div>
              </div>

              {/* Close Icon */}
              <button
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 active:scale-95 flex items-center justify-center text-white/50 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Action Buttons Section */}
            <div className="p-5 space-y-3 overflow-y-auto">
              
              {/* PRIMARY CTA: PLAY PIM */}
              <button
                onClick={() => {
                  onClose();
                  onPlayPim();
                }}
                className="w-full py-4 px-6 font-mono font-black text-sm uppercase tracking-widest flex items-center justify-center gap-3 transition-all active:scale-[0.98] shadow-lg cursor-pointer"
                style={{
                  clipPath: 'polygon(8px 0%, 100% 0%, calc(100% - 8px) 100%, 0% 100%)',
                  background: 'linear-gradient(135deg, #00f0ff, #ff1493)',
                  color: '#000',
                  boxShadow: '0 0 25px rgba(0, 240, 255, 0.4)',
                  minHeight: 52,
                }}
              >
                <Play size={18} fill="#000" />
                <span>PLAY PIM RHYTHM GAME</span>
                <Sparkles size={16} />
              </button>

              {/* SECONDARY ROW: Dossier & Listen */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  onClick={() => {
                    onClose();
                    onOpenDetails();
                  }}
                  className="py-3.5 px-4 bg-white/10 hover:bg-white/15 active:scale-[0.98] border border-white/15 flex items-center justify-center gap-2 text-white font-mono text-xs font-bold uppercase tracking-wider cursor-pointer"
                  style={{
                    clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                    minHeight: 46,
                  }}
                >
                  <Info size={15} className="text-[#00E5FF]" />
                  <span>VIEW DOSSIER</span>
                </button>

                <button
                  onClick={() => {
                    onClose();
                    onListen();
                  }}
                  className="py-3.5 px-4 bg-white/10 hover:bg-white/15 active:scale-[0.98] border border-white/15 flex items-center justify-center gap-2 text-white font-mono text-xs font-bold uppercase tracking-wider cursor-pointer"
                  style={{
                    clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                    minHeight: 46,
                  }}
                >
                  <Disc size={15} className="text-[#39FF14]" />
                  <span>JUST LISTEN</span>
                </button>
              </div>

              {/* AUXILIARY ACTIONS ROW */}
              <div className="grid grid-cols-2 gap-2.5">
                {onFlip && (
                  <button
                    onClick={() => {
                      onFlip();
                      onClose();
                    }}
                    className="py-3 px-3 bg-white/5 hover:bg-white/10 active:scale-[0.98] border border-white/10 flex items-center justify-center gap-1.5 text-white/80 font-mono text-[11px] font-bold uppercase tracking-wider cursor-pointer"
                    style={{
                      clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                      minHeight: 44,
                    }}
                  >
                    <RotateCw size={13} />
                    <span>FLIP 3D CARD</span>
                  </button>
                )}

                <button
                  onClick={handleShare}
                  className="py-3 px-3 bg-white/5 hover:bg-white/10 active:scale-[0.98] border border-white/10 flex items-center justify-center gap-1.5 text-white/80 font-mono text-[11px] font-bold uppercase tracking-wider cursor-pointer"
                  style={{
                    clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                    minHeight: 44,
                  }}
                >
                  <Share2 size={13} />
                  <span>SHARE CARD</span>
                </button>
              </div>

              {/* FUSION / BURN ACTIONS (Conditional) */}
              {canFuse && onFuse && (
                <button
                  onClick={() => {
                    onClose();
                    onFuse();
                  }}
                  className="w-full py-3.5 px-4 text-white font-mono font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 shadow-[0_0_15px_rgba(255,56,0,0.4)] cursor-pointer active:scale-95"
                  style={{
                    clipPath: 'polygon(8px 0%, 100% 0%, calc(100% - 8px) 100%, 0% 100%)',
                    background: 'linear-gradient(90deg, #ff3800, #ff6600)',
                    minHeight: 48,
                  }}
                >
                  <Flame size={16} fill="#fff" />
                  <span>FUSE 3 COPIES → NEXT TIER</span>
                </button>
              )}

              {canBurn && onBurn && (
                <button
                  onClick={() => {
                    onClose();
                    onBurn();
                  }}
                  className="w-full py-3 px-4 bg-red-500/10 border border-red-500/30 text-red-400 font-mono font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                  style={{
                    clipPath: 'polygon(8px 0%, 100% 0%, calc(100% - 8px) 100%, 0% 100%)',
                    minHeight: 46,
                  }}
                >
                  <Flame size={15} />
                  <span>BURN EXCESS COPY</span>
                </button>
              )}

            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
