import { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link, useLocation } from 'wouter';
import { useVaultStore } from '../store/useVaultStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLoadingToast } from '../store/useLoadingToast';
import { 
  Gift, Music, CheckCircle, AlertTriangle, ExternalLink, 
  Zap, Award, Image as ImageIcon, Sparkles, KeyRound, Download 
} from 'lucide-react';
import { 
  redeemBonusCode, fetchAllCards, findCardWithFallback, 
  type VaultCard, type OwnedCard 
} from '../services/vaultService';
import { getCoverUrlForRarity } from '../utils/rarityArtwork';
import { audioManager } from '../game/audio';
import DecryptionAnimation from '../components/DecryptionAnimation';
import {
  getUltraRewardStats, claimUltraRewards, fetchClaimedUltraIds, claimMythicStems, fetchAskedStemIds,
  type UltraRewardStats,
} from '../services/rewardClaims';

type FormState = 'idle' | 'submitting' | 'done' | 'error';
type CodeState = 'idle' | 'redeeming' | 'success' | 'error';

interface ClaimForm {
  name: string;
  email: string;
  farcaster: string;
  wallet: string;
  note: string;
}

const EMPTY: ClaimForm = { name: '', email: '', farcaster: '', wallet: '', note: '' };

function InputField({
  label, sublabel, value, onChange, type = 'text', placeholder, required,
}: {
  label: string; sublabel?: string; value: string; onChange: (v: string) => void;
  type?: string; placeholder?: string; required?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between">
        <label className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#ffd700]/70">
          {label}{required && <span style={{ color: '#ff3800' }}> *</span>}
        </label>
        {sublabel && <span className="text-[9px] font-mono text-white/20">{sublabel}</span>}
      </div>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        style={{
          background: 'rgba(255,215,0,0.04)',
          border: '1px solid rgba(255,215,0,0.18)',
          borderRadius: '6px',
          padding: '10px 14px',
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '13px',
          color: '#faf0d8',
          outline: 'none',
          width: '100%',
          transition: 'border-color 0.2s, box-shadow 0.2s',
        }}
        onFocus={e => {
          e.target.style.borderColor = 'rgba(255,215,0,0.5)';
          e.target.style.boxShadow = '0 0 0 3px rgba(255,215,0,0.06)';
        }}
        onBlur={e => {
          e.target.style.borderColor = 'rgba(255,215,0,0.18)';
          e.target.style.boxShadow = 'none';
        }}
      />
    </div>
  );
}

function TextareaField({
  label, sublabel, value, onChange, placeholder,
}: {
  label: string; sublabel?: string; value: string; onChange: (v: string) => void; placeholder?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between">
        <label className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#ffd700]/70">
          {label}
        </label>
        {sublabel && <span className="text-[9px] font-mono text-white/20">{sublabel}</span>}
      </div>
      <textarea
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        rows={4}
        style={{
          background: 'rgba(255,215,0,0.04)',
          border: '1px solid rgba(255,215,0,0.18)',
          borderRadius: '6px',
          padding: '10px 14px',
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '12px',
          color: '#faf0d8',
          outline: 'none',
          width: '100%',
          resize: 'vertical',
          minHeight: '96px',
          transition: 'border-color 0.2s, box-shadow 0.2s',
        }}
        onFocus={e => {
          e.target.style.borderColor = 'rgba(255,215,0,0.5)';
          e.target.style.boxShadow = '0 0 0 3px rgba(255,215,0,0.06)';
        }}
        onBlur={e => {
          e.target.style.borderColor = 'rgba(255,215,0,0.18)';
          e.target.style.boxShadow = 'none';
        }}
      />
    </div>
  );
}

export default function ClaimPage() {
  const [form, setForm] = useState<ClaimForm>(EMPTY);
  const [state, setState] = useState<FormState>('idle');

  // Bonus Code States
  const [bonusCode, setBonusCode] = useState('');
  const [codeState, setCodeState] = useState<CodeState>('idle');
  const [codeError, setCodeError] = useState('');
  const [ageGateCode, setAgeGateCode] = useState<string | null>(null);
  const [rewardClaimed, setRewardClaimed] = useState<{
    type: string;
    value: string;
    details?: {
      tokensGranted?: number;
      card?: VaultCard;
      skinUnlocked?: string;
    };
  } | null>(null);

  // Decryption Animation flow
  const [animationReward, setAnimationReward] = useState<{
    type: string;
    value: string;
    details?: any;
    result?: any;
    code?: string;
  } | null>(null);

  const [, setLocation] = useLocation();
  const { user, setShowAuthModal } = useAuthStore();
  const { collection, loadVaultData, startReveal, addToCollection } = useVaultStore();

  // Check for ultra rewards in the user's collection
  const ultraCards = useMemo(() => {
    return collection.filter(c => c.ultraReward);
  }, [collection]);

  const hasReward = ultraCards.length > 0;

  // Global custom song counts (every vault) and this player's claims on record.
  const [rewardStats, setRewardStats] = useState<UltraRewardStats | null>(null);
  const [serverClaimedIds, setServerClaimedIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    getUltraRewardStats().then(s => { if (live) setRewardStats(s); });
    if (user) fetchClaimedUltraIds().then(ids => { if (live) setServerClaimedIds(ids); });
    return () => { live = false; };
  }, [user, state]);

  // Claims submitted before the server recorded them (older build, or the call failed) only
  // live in localStorage. Once we know the server's list, record those so they count.
  const [reconciled, setReconciled] = useState(false);
  useEffect(() => {
    if (!user || reconciled || ultraCards.length === 0) return;
    let live = true;
    fetchClaimedUltraIds().then(async (ids) => {
      const pending = ultraCards
        .filter(c => !ids.has(c.id) && localStorage.getItem(`ultra_claimed_${c.id}`) === 'true')
        .map(c => c.id);
      const recorded = pending.length ? await claimUltraRewards(pending) : [];
      if (!live) return;
      setReconciled(true);
      if (recorded && recorded.length) {
        setServerClaimedIds(prev => new Set([...prev, ...ids, ...recorded]));
        getUltraRewardStats().then(s => { if (live) setRewardStats(s); });
      }
    });
    return () => { live = false; };
  }, [user, ultraCards, reconciled]);
  const rewardMax = rewardStats?.max ?? 5;

  // Mythic cards: each one unlocks that day's session stems.
  const mythicCards = useMemo(() => collection.filter(c => c.card.rarity === 'mythic'), [collection]);
  useEffect(() => {
    if (window.location.hash !== '#stems' || !user) return;
    const t = setTimeout(() => document.getElementById('stems')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
    return () => clearTimeout(t);
  }, [user]);
  const [stemsState, setStemsState] = useState<Record<string, { busy?: boolean; error?: string; url?: string; asked?: boolean }>>({});
  useEffect(() => {
    if (!user) return;
    let live = true;
    fetchAskedStemIds().then(ids => { if (live) setStemsState(s => ({ ...Object.fromEntries(ids.map(id => [id, { asked: true }])), ...s })); });
    return () => { live = false; };
  }, [user]);
  const handleClaimStems = async (collectionId: string) => {
    audioManager.playSfx('tap_nav', 0.3);
    setStemsState(s => ({ ...s, [collectionId]: { ...s[collectionId], busy: true, error: undefined } }));
    const res = await claimMythicStems(collectionId);
    if (res.requested) {
      audioManager.playSfx('tap_nav', 0.5);
      setStemsState(s => ({ ...s, [collectionId]: { asked: true } }));
    } else if (res.ok) {
      audioManager.playSfx('hidden_secret_found', 0.9);
      setStemsState(s => ({ ...s, [collectionId]: { url: res.url } }));
      window.open(res.url, '_blank', 'noopener');
    } else {
      audioManager.playSfx('locked_out', 0.8);
      setStemsState(s => ({ ...s, [collectionId]: { ...s[collectionId], busy: false, error: res.error } }));
    }
  };

  // Check claimed status for Ultra Cards (server record, or this browser's older local flag)
  const ultraClaims = useMemo(() => {
    const claimsMap: Record<string, boolean> = {};
    let count = 0;
    for (const c of ultraCards) {
      const isClaimed = serverClaimedIds.has(c.id) || localStorage.getItem(`ultra_claimed_${c.id}`) === 'true';
      claimsMap[c.id] = isClaimed;
      if (isClaimed) count++;
    }
    return { claimsMap, claimedCount: count };
  }, [ultraCards, serverClaimedIds]);

  const allPrizesClaimed = ultraCards.length > 0 && ultraClaims.claimedCount === ultraCards.length;

  const handleAnimationClose = async () => {
    if (!animationReward) return;

    const reward = animationReward;
    setAnimationReward(null);

    // If card or pack, we trigger the redirect to reveal
    if (reward.type === 'pack' && reward.result?.cards) {
      const pool = await fetchAllCards();
      const mappedCards = reward.result.cards.map((c: any) => {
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

    if (reward.type === 'card' && reward.result?.card) {
      const pool = await fetchAllCards();
      const c = reward.result.card;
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

    // Otherwise, show static success box on ClaimPage
    setRewardClaimed(reward);
    setCodeState('success');
  };

  const field = (key: keyof ClaimForm) => ({
    value: form[key],
    onChange: (v: string) => setForm(f => ({ ...f, [key]: v })),
  });

  const handleBonusRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bonusCode.trim()) return;

    setCodeState('redeeming');
    setCodeError('');
    setRewardClaimed(null);
    setAnimationReward(null);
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
        let details: any = {};
        if (res.rewardType === 'tokens') {
          details.tokensGranted = parseInt(res.rewardValue, 10);
        } else if (res.rewardType === 'background_skin') {
          details.skinUnlocked = res.rewardValue;
        } else if (res.rewardType === 'card' && res.result?.card) {
          const pool = await fetchAllCards();
          const parent = findCardWithFallback(pool, res.result.card.card_id, res.result.card.rarity);
          details.card = parent;
        } else if (res.rewardType === 'pack' && res.result?.cards?.[0]) {
          const pool = await fetchAllCards();
          const parent = findCardWithFallback(pool, res.result.cards[0].card_id, res.result.cards[0].rarity);
          details.card = parent;
        }

        void useVaultStore.getState().loadVaultData(true);

        audioManager.playSfx("hidden_secret_found", 0.95);
        setAnimationReward({
          type: res.rewardType,
          value: res.rewardValue,
          details,
          result: res.result,
          code: bonusCode.trim().toUpperCase()
        });
        setCodeState('success');
        setBonusCode('');
        window.dispatchEvent(new Event('vault:points_updated'));
      } else {
        audioManager.playSfx("locked_out", 0.8);
        setCodeError(res.error || 'Couldn\'t redeem that code. Try again.');
        setCodeState('error');
      }
    } catch (err: any) {
      audioManager.playSfx("error", 0.8);
      useLoadingToast.getState().hide();
      audioManager.playSfx('error', 0.6);
      setCodeError(err.message || 'Couldn\'t check that code. Try again.');
      setCodeState('error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name || !form.email) return;

    setState('submitting');
    audioManager.playSfx('tap_nav', 0.3);

    // Record the claim server-side so it counts toward the global claimed total.
    // Send every card without a server record, including ones only flagged in this browser.
    const unrecordedIds = ultraCards.filter(c => !serverClaimedIds.has(c.id)).map(c => c.id);
    const recorded = await claimUltraRewards(unrecordedIds);
    if (recorded) setServerClaimedIds(prev => new Set([...prev, ...recorded]));

    // Keep the local flag too, for browsers on an older server without the claims table
    ultraCards.forEach(c => {
      localStorage.setItem(`ultra_claimed_${c.id}`, 'true');
    });

    const subject = encodeURIComponent('TH3V4ULT ULTRA REWARD CLAIM');
    const body = encodeURIComponent(
      `Name: ${form.name}\nEmail: ${form.email}\nFarcaster: ${form.farcaster || '-'}\nWallet: ${form.wallet || '-'}\n\nNote from winner:\n${form.note || '-'}\n\n---\nCard IDs: ${ultraCards.map(c => c.cardId).join(', ')}\nClaim submitted via th3vault`
    );
    window.open(`mailto:claim@th3scr1b3.art?subject=${subject}&body=${body}`, '_blank');

    setState('done');
  };

  // ── 1. Unauthenticated Wall ────────────────────────────────────────────────
  if (!user) {
    return (
      <div
        className="flex-1 flex flex-col items-center justify-center px-4 py-16"
        style={{
          minHeight: '100dvh',
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          paddingBottom: 'calc(var(--fc-safe-area-bottom, 0px) + env(safe-area-inset-bottom, 0px) + 6rem)',
        }}
      >
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col items-center gap-6 text-center max-w-sm glass-panel p-8 border border-white/10"
          style={{
            clipPath: 'polygon(10px 0%, 100% 0%, calc(100% - 10px) 100%, 0% 100%)',
          }}
        >
          <div style={{
            width: '64px', height: '64px', borderRadius: '50%',
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.1)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <KeyRound size={26} className="text-[#ff3800]" />
          </div>
          <div>
            <h1 className="text-2xl font-black uppercase mb-2 text-white" style={{ fontFamily: '"Impact", "Arial Black", sans-serif' }}>
              Sign In Required
            </h1>
            <p className="text-xs font-mono leading-relaxed text-zinc-400">
              Sign in or continue as a guest to claim rewards.
            </p>
          </div>
          <button
            onClick={() => {
              audioManager.playSfx('tap_nav', 0.4);
              setShowAuthModal(true);
            }}
            className="px-6 py-3 font-mono font-bold text-xs uppercase tracking-wider text-black bg-[#ff3800] border-2 border-black shadow-[3px_3px_0_#000] hover:scale-105 active:scale-95 transition-all cursor-pointer"
            style={{
              minHeight: '48px',
              clipPath: 'polygon(8px 0%, 100% 0%, calc(100% - 8px) 100%, 0% 100%)',
            }}
          >
            Sign In
          </button>
        </motion.div>
      </div>
    );
  }

  // ── 2. Claim Done State ────────────────────────────────────────────────────
  if (state === 'done') {
    return (
      <div
        className="flex-1 flex flex-col items-center justify-center px-4 py-16"
        style={{
          minHeight: '100dvh',
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          paddingBottom: 'calc(var(--fc-safe-area-bottom, 0px) + env(safe-area-inset-bottom, 0px) + 6rem)',
        }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="flex flex-col items-center gap-6 text-center max-w-sm glass-panel p-8 border border-[#ffd700]/30 shadow-2xl"
          style={{
            clipPath: 'polygon(10px 0%, 100% 0%, calc(100% - 10px) 100%, 0% 100%)',
          }}
        >
          <motion.div
            animate={{ scale: [1, 1.06, 1] }}
            transition={{ repeat: Infinity, duration: 2.4, ease: 'easeInOut' }}
            style={{
              width: '80px', height: '80px', borderRadius: '50%',
              background: 'linear-gradient(145deg, #ffd700, #ff9900)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 0 30px rgba(255,180,0,0.4), 0 0 0 6px rgba(255,215,0,0.06)',
            }}
          >
            <CheckCircle size={32} color="#000" strokeWidth={2.5} />
          </motion.div>

          <div>
            <p className="text-[9px] font-mono font-bold tracking-widest uppercase mb-2 text-[#ffd700]">
              ★ CLAIM RECEIVED ★
            </p>
            <h1 className="text-3xl font-black uppercase mb-3 text-white" style={{ fontFamily: '"Impact", "Arial Black", sans-serif' }}>
              Success
            </h1>
            <p className="text-xs font-mono leading-relaxed text-zinc-400">
              th3scr1b3 will review your creative direction and reach out to coordinate your custom track.
            </p>
          </div>

          <Link
            to="/vault"
            onClick={() => audioManager.playSfx('tap_nav', 0.2)}
            className="px-6 py-2.5 bg-white/5 border border-white/10 font-mono font-bold text-xs uppercase tracking-wider text-white hover:bg-white/10 inline-flex items-center justify-center"
            style={{
              minHeight: '46px',
              clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
            }}
          >
            Return to Vault
          </Link>
        </motion.div>
      </div>
    );
  }

  // ── 3. Unified Claim & Redeem View ─────────────────────────────────────────
  return (
    <div
      className="flex-1 px-4 pt-2 max-w-xl mx-auto w-full space-y-12"
      style={{
        minHeight: '100dvh',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        paddingBottom: 'calc(var(--fc-safe-area-bottom, 0px) + env(safe-area-inset-bottom, 0px) + 6.5rem)',
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-8"
      >
        {/* Title */}
        <div className="text-center space-y-2">
          <h1 className="text-4xl font-black uppercase tracking-tight text-white" style={{ fontFamily: '"Impact", "Arial Black", sans-serif' }}>
            Redeem Rewards
          </h1>
          <p className="text-xs font-mono text-zinc-400 uppercase tracking-widest">// CODES, PRIZES & BONUSES</p>
        </div>

        {/* BIRTHDAY BONUS PROMO — code 10031981 → free bombshell 2x pack.
            Explicitly named per Bryan 2026-10-01 (bonus codes are otherwise easter eggs). */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          className="relative overflow-hidden rounded-2xl border-2 border-[#ffd700]/50 p-5"
          style={{
            background: 'linear-gradient(135deg, #1a1300 0%, #0d0d0d 60%, #1a0a2e 100%)',
            boxShadow: '4px 4px 0 #000, 0 0 32px rgba(255,215,0,0.12)',
          }}
        >
          <div className="scanlines absolute inset-0 opacity-10 pointer-events-none" />
          <div className="relative z-10 flex items-center gap-4 flex-wrap">
            <div className="p-3 rounded-xl border border-[#ffd700]/30 bg-[#ffd700]/10 text-[#ffd700] shrink-0">
              <Gift size={22} />
            </div>
            <div className="flex-1 min-w-[200px]">
              <div className="font-mono text-[8px] font-black uppercase tracking-[0.3em] text-[#ffd700]/70">
                Birthday bonus · th3scr1b3
              </div>
              <div className="font-mono text-sm font-black uppercase tracking-wider text-white mt-1">
                Free bombshell 2x pack
              </div>
              <p className="font-mono text-[10px] text-zinc-400 mt-1 leading-relaxed">
                Enter code <span className="text-[#ffd700] font-black tracking-widest">10031981</span> below to decrypt your birthday pack. One per player.
              </p>
            </div>
            <div
              className="px-4 py-2 font-mono text-sm font-black tracking-[0.2em] text-black bg-[#ffd700] rounded-lg border-2 border-black shadow-[3px_3px_0_#000] shrink-0 select-all"
              style={{ transform: 'rotate(1.5deg)' }}
            >
              10031981
            </div>
          </div>
        </motion.div>

        {/* SECTION A: BONUS CODE DECRYPTOR */}
        <div className="glass-panel p-6 border-t-2 border-white/20 shadow-xl space-y-6 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-2.5 h-2.5 border-t border-r border-[#ffd700]/30" />
          <div className="absolute bottom-0 left-0 w-2.5 h-2.5 border-b border-l border-[#ffd700]/30" />

          <div>
            <span className="text-[8px] font-mono text-zinc-500 uppercase tracking-[0.3em]">// PROMO_DECRYPTOR_v1.02</span>
            <h2 className="text-lg font-mono font-bold uppercase text-white mt-1">Enter Bonus Code</h2>
          </div>

          <form onSubmit={handleBonusRedeem} className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={bonusCode}
                onChange={e => setBonusCode(e.target.value)}
                placeholder="e.g. BETA2026"
                disabled={codeState === 'redeeming'}
                className="flex-1 bg-white/5 border border-white/10 rounded-lg px-4 py-3 font-mono text-sm tracking-wider uppercase text-white outline-none focus:border-[#ffd700]/50"
              />
              <button
                type="submit"
                disabled={codeState === 'redeeming' || !bonusCode.trim()}
                className="px-6 py-3 font-mono font-bold text-xs uppercase tracking-wider text-black bg-[#ffd700] hover:scale-102 active:scale-98 transition-all disabled:opacity-40 cursor-pointer"
                style={{
                  minHeight: '48px',
                  clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                  border: '2px solid #000',
                  boxShadow: '3px 3px 0 #000',
                }}
              >
                {codeState === 'redeeming' ? 'Decrypting...' : 'Redeem Code'}
              </button>
            </div>

            {/* Error Message */}
            {codeState === 'error' && (
              <div className="flex items-center gap-2 text-xs font-mono text-[#ff3800] bg-[#ff3800]/5 border border-[#ff3800]/20 p-3 rounded">
                <AlertTriangle size={14} className="shrink-0" />
                <span>{codeError}</span>
              </div>
            )}
          </form>

          {/* Decryption Animation */}
          <AnimatePresence>
            {codeState === 'success' && animationReward && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="mt-4"
              >
                <DecryptionAnimation reward={animationReward} onClose={handleAnimationClose} />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Success Reward Splash */}
          <AnimatePresence>
            {codeState === 'success' && !animationReward && rewardClaimed && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="border border-[#39FF14]/30 bg-[#39FF14]/5 p-5 rounded-lg space-y-4 text-center animate-in fade-in zoom-in-95 duration-200"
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

                {/* Card display */}
                {rewardClaimed.type === 'card' && rewardClaimed.details?.card && (
                  <div className="py-2 flex flex-col items-center">
                    <div className="w-16 h-16 rounded overflow-hidden border border-white/20 mb-3 shadow-lg">
                      <img 
                        src={getCoverUrlForRarity(rewardClaimed.details.card.coverUrl, rewardClaimed.details.card.rarity)} 
                        alt="Reward card Art" 
                        className="w-full h-full object-cover" 
                      />
                    </div>
                    <div className="font-mono text-[9px] tracking-widest uppercase" style={{ color: 'var(--color-neon-cyan)' }}>
                      [{rewardClaimed.details.card.rarity}] CARD CLAIM
                    </div>
                    <div className="text-lg font-black uppercase text-white mt-1 leading-none">
                      {rewardClaimed.details.card.title}
                    </div>
                    <div className="text-[8px] font-mono text-white/40 mt-1 uppercase">
                      ADDED TO YOUR COLLECTION
                    </div>
                  </div>
                )}

                {/* Skin display */}
                {rewardClaimed.type === 'background_skin' && (
                  <div className="py-2 flex flex-col items-center">
                    <div className="w-20 h-10 rounded border border-[#ff3800]/40 bg-radial-gradient flex items-center justify-center mb-3 shadow-[0_0_15px_rgba(255,56,0,0.15)]">
                      <ImageIcon size={20} className="text-[#ffd700]" />
                    </div>
                    <div className="font-mono text-[9px] tracking-widest text-[#ffd700] uppercase">
                      EXCLUSIVE THEME
                    </div>
                    <div className="text-base font-black uppercase text-white mt-1">
                      {rewardClaimed.details?.skinUnlocked?.replace('_', ' ')}
                    </div>
                    <div className="text-[8px] font-mono text-white/40 mt-1.5 leading-relaxed max-w-xs mx-auto uppercase">
                      Theme unlocked. Find it in Options.
                    </div>
                  </div>
                )}

                {rewardClaimed.type === 'age_verification' && (
                  <div className="py-2 flex flex-col items-center">
                    <div className="w-12 h-12 rounded-full border border-red-500/40 bg-red-950/20 flex items-center justify-center mb-3 shadow-[0_0_15px_rgba(239,68,68,0.15)]">
                      <span className="text-[18px]">🔞</span>
                    </div>
                    <div className="font-mono text-[9px] tracking-widest text-[#ffd700] uppercase">
                      CONTENT UNLOCKED
                    </div>
                    <div className="text-base font-black uppercase text-white mt-1">
                      {rewardClaimed.details?.skinUnlocked}
                    </div>
                    <div className="text-[8px] font-mono text-white/40 mt-1.5 leading-relaxed max-w-xs mx-auto uppercase">
                      Stella Luxx content is unlocked on your profile.
                    </div>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* SECTION B: ELITE REWARDS (CUSTOM SONGS FOR ULTRA CARD OWNERS) */}
        <div className="glass-panel p-6 border border-white/10 shadow-xl space-y-6 relative">
          <div>
            <span className="text-[8px] font-mono text-zinc-500 uppercase tracking-[0.3em]">// ELITE_REPLAY_GATE</span>
            <h2 className="text-lg font-mono font-bold uppercase text-white mt-1">Elite Custom Song Claim</h2>
          </div>

          {/* Global custom song counts: every vault, not just this player's */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 bg-white/5 border border-white/10 rounded-lg text-center">
              <div className="text-[8px] font-mono text-zinc-400 uppercase tracking-wider">Found worldwide</div>
              <div className="text-xl font-black font-mono text-white mt-1">
                {rewardStats ? rewardStats.found : '–'} / {rewardMax}
              </div>
            </div>
            <div className="p-3 bg-white/5 border border-white/10 rounded-lg text-center">
              <div className="text-[8px] font-mono text-zinc-400 uppercase tracking-wider">Claimed worldwide</div>
              <div className="text-xl font-black font-mono text-[#ffd700] mt-1">
                {rewardStats ? rewardStats.claimed : '–'} / {rewardStats ? rewardStats.found : '–'}
              </div>
            </div>
          </div>

          {!hasReward ? (
            <div className="border border-white/5 bg-white/[0.01] p-6 rounded-lg text-center space-y-3">
              <AlertTriangle size={24} className="mx-auto text-white/20" />
              <div className="text-xs font-mono font-bold text-white/40 uppercase tracking-widest">Locked — No Ultra Card Found</div>
              
              <div className="inline-block px-3 py-1 bg-white/5 border border-white/10 rounded font-mono text-[9px] text-[#ff3800] uppercase tracking-wider">
                {rewardStats && rewardStats.found >= rewardMax
                  ? `All ${rewardMax} custom songs have been found`
                  : `${rewardStats ? Math.max(rewardMax - rewardStats.found, 0) : '?'} of ${rewardMax} custom songs still hidden`}
              </div>

              <p className="text-[10px] font-mono text-zinc-500 leading-relaxed max-w-sm mx-auto uppercase">
                Flip your cards. Find an Ultra reward on a card back and this unlocks so you can claim a custom track.
              </p>
              <Link
                to="/vault/collection"
                onClick={() => audioManager.playSfx('tap_nav', 0.2)}
                className="inline-block mt-2 px-4 py-2 border border-white/10 rounded font-mono font-bold text-[9px] uppercase tracking-wider text-white hover:bg-white/5"
              >
                Inspect Collection
              </Link>
            </div>
          ) : (
            <div className="space-y-6 animate-in fade-in duration-300">
              {/* Prize Count Statistics Banner */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-white/5 border border-white/10 rounded-lg text-center">
                  <div className="text-[8px] font-mono text-zinc-400 uppercase tracking-wider">You Found</div>
                  <div className="text-xl font-black font-mono text-white mt-1">{ultraCards.length} / {rewardMax}</div>
                </div>
                <div className="p-3 bg-white/5 border border-white/10 rounded-lg text-center">
                  <div className="text-[8px] font-mono text-zinc-400 uppercase tracking-wider">You Claimed</div>
                  <div className="text-xl font-black font-mono text-[#ffd700] mt-1">
                    {ultraClaims.claimedCount} / {ultraCards.length}
                  </div>
                </div>
              </div>

              {allPrizesClaimed && (
                <div className="p-4 bg-[#39FF14]/10 border border-[#39FF14]/30 rounded-lg text-center space-y-2">
                  <div className="text-xs font-mono font-bold text-[#39FF14] uppercase tracking-widest flex items-center justify-center gap-1.5">
                    <span>🏆</span>
                    <span>All Prizes Claimed</span>
                  </div>
                  <p className="text-[9px] font-mono text-zinc-400 leading-relaxed uppercase">
                    You've claimed every secret prize in your collection. th3scr1b3 is working on your tracks.
                  </p>
                </div>
              )}

              {/* List of Ultra Cards with claim badges */}
              <div className="space-y-2.5">
                <div className="text-[9px] font-mono text-zinc-500 uppercase tracking-wider">// SECRET_VAULT_ASSETS</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ultraCards.map((c) => {
                    const isClaimed = ultraClaims.claimsMap[c.id];
                    return (
                      <div key={c.id} className="flex items-center gap-3 p-2 bg-black/40 border border-white/5 rounded-lg">
                        <div className="w-10 h-10 rounded overflow-hidden border border-white/10 shrink-0">
                          <img
                            src={getCoverUrlForRarity(c.card.coverUrl, c.card.rarity)}
                            alt=""
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              const orig = c.card.coverUrl;
                              if (e.currentTarget.src !== orig && orig) {
                                e.currentTarget.src = orig;
                              }
                            }}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[9px] font-mono text-zinc-400">Day #{c.card.day}</div>
                          <div className="text-xs font-bold text-white truncate leading-tight">{c.card.title}</div>
                        </div>
                        <span className={`px-2 py-0.5 rounded text-[8px] font-mono font-bold uppercase shrink-0 border ${
                          isClaimed 
                            ? 'bg-[#39FF14]/10 border-[#39FF14]/30 text-[#39FF14]' 
                            : 'bg-[#ffd700]/10 border-[#ffd700]/30 text-[#ffd700]'
                        }`}>
                          {isClaimed ? 'Claimed' : 'Unclaimed'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {!allPrizesClaimed && (
                <form onSubmit={handleSubmit} className="space-y-5 border-t border-white/5 pt-6">
                  <div className="flex items-center gap-2.5 p-3.5 bg-[#ffd700]/5 border border-[#ffd700]/20 rounded-lg">
                    <Gift size={16} className="text-[#ffd700]" />
                    <span className="text-[10px] font-mono font-bold text-[#ffd700] uppercase tracking-wider">
                      {ultraCards.length - ultraClaims.claimedCount} Unclaimed Prize Card{ultraCards.length - ultraClaims.claimedCount > 1 ? 's' : ''} detected. Form Unlocked!
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <InputField label="Your Name" required placeholder="First & last" {...field('name')} />
                    <InputField label="Email Address" type="email" required placeholder="you@example.com" sublabel="keeps it private" {...field('email')} />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <InputField label="Farcaster Handle" placeholder="@handle" sublabel="optional" {...field('farcaster')} />
                    <InputField label="Recipient Wallet" placeholder="0x..." sublabel="optional" {...field('wallet')} />
                  </div>

                  <TextareaField
                    label="Creative Direction"
                    sublabel="optional — helps th3scr1b3 write"
                    placeholder="Give th3scr1b3 a mood, a topic, a specific speed/bpm, or general direction. We will write and record this just for you."
                    {...field('note')}
                  />

                  <button
                    type="submit"
                    disabled={!form.name || !form.email || state === 'submitting'}
                    className="w-full py-3.5 font-mono font-bold text-xs uppercase tracking-widest text-black bg-[#ffd700] hover:scale-101 active:scale-98 transition-all disabled:opacity-40 cursor-pointer"
                    style={{
                      minHeight: '50px',
                      clipPath: 'polygon(8px 0%, 100% 0%, calc(100% - 8px) 100%, 0% 100%)',
                      border: '2px solid #000',
                      boxShadow: '4px 4px 0 #000',
                    }}
                  >
                    {state === 'submitting' ? 'Submitting...' : '✦ Submit Creative Claim'}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* SECTION C: MYTHIC STEMS (SESSION STEMS FOR MYTHIC CARD OWNERS) */}
        <div id="stems" className="glass-panel p-6 border border-white/10 shadow-xl space-y-5 relative scroll-mt-20">
          <div>
            <span className="text-[8px] font-mono text-zinc-500 uppercase tracking-[0.3em]">// MYTHIC_STEM_VAULT</span>
            <h2 className="text-lg font-mono font-bold uppercase text-white mt-1">Mythic Stem Download</h2>
            <p className="text-[10px] font-mono text-zinc-500 leading-relaxed uppercase mt-1">
              Every Mythic card unlocks its song's stems. They're made after you claim them, so check back here to download.
            </p>
          </div>

          {mythicCards.length === 0 ? (
            <div className="border border-white/5 bg-white/[0.01] p-6 rounded-lg text-center space-y-3">
              <AlertTriangle size={24} className="mx-auto text-white/20" />
              <div className="text-xs font-mono font-bold text-white/40 uppercase tracking-widest">Locked — No Mythic Card Found</div>
              <p className="text-[10px] font-mono text-zinc-500 leading-relaxed max-w-sm mx-auto uppercase">
                Pull a Mythic from any pack and its stems show up here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2">
              {mythicCards.map((c) => {
                const st = stemsState[c.id] || {};
                return (
                  <div key={c.id} className="p-2 bg-black/40 border border-[#ffd700]/15 rounded-lg space-y-2">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded overflow-hidden border border-[#ffd700]/30 shrink-0">
                        <img src={getCoverUrlForRarity(c.card.coverUrl, c.card.rarity)} alt="" className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[9px] font-mono text-zinc-400">Day #{c.card.day}</div>
                        <div className="text-xs font-bold text-white truncate leading-tight">{c.card.title}</div>
                      </div>
                      {/* Download again asks for a fresh link: signed links expire */}
                      {st.url ? (
                        <button
                          type="button"
                          onClick={() => handleClaimStems(c.id)}
                          disabled={st.busy}
                          className="px-3 py-2 rounded font-mono font-bold text-[9px] uppercase tracking-wider shrink-0 border bg-[#39FF14]/10 border-[#39FF14]/30 text-[#39FF14] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <Download size={11} /> {st.busy ? 'Unlocking…' : 'Download again'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleClaimStems(c.id)}
                          disabled={st.busy}
                          className="px-3 py-2 font-mono font-bold text-[9px] uppercase tracking-wider text-black bg-[#ffd700] shrink-0 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                          style={{ border: '2px solid #000', boxShadow: '2px 2px 0 #000', minHeight: '36px' }}
                        >
                          <Download size={11} /> {st.busy ? 'Checking…' : st.asked ? 'Check again' : 'Claim stems'}
                        </button>
                      )}
                    </div>
                    {st.asked && !st.error && <p className="text-xs text-white/80">You've asked for these. They'll download from here once they're made.</p>}
                    {st.error && (
                      <div className="flex items-center gap-2 text-[10px] font-mono text-[#ff3800]">
                        <AlertTriangle size={12} className="shrink-0" />
                        <span>{st.error}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </motion.div>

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
                  className="py-2.5 bg-red-600 hover:bg-red-500 border border-red-500 text-white font-mono text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer text-center"
                  style={{
                    minHeight: '44px',
                    clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                  }}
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
                  className="py-2.5 bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-white/60 hover:text-white font-mono text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer text-center"
                  style={{
                    minHeight: '44px',
                    clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                  }}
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
