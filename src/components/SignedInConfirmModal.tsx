import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { BadgeCheck, ArrowRight, Mail, Wallet, Fingerprint, Github, Sparkles } from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore';
import { supabase } from '../services/supabaseClient';
import { audioManager } from '../game/audio';

/**
 * SignedInConfirmModal — pops exactly once per real sign-in (email, passkey,
 * wallet, or OAuth) so the user gets visible proof the identity actually changed.
 */
export default function SignedInConfirmModal() {
  const { 
    showSignedInConfirm, 
    signedInAlias, 
    signedInMethod, 
    signedInEmail, 
    user, 
    setShowSignedInConfirm,
    registerPasskey,
    isPasskeySupported,
  } = useAuthStore();

  // After an email sign-in, offer a passkey so next time needs no code.
  const [passkey, setPasskey] = useState<'hidden' | 'offer' | 'busy' | 'added'>('hidden');
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  useEffect(() => {
    setPasskey('hidden');
    setPasskeyError(null);
    if (!showSignedInConfirm || signedInMethod !== 'email' || !isPasskeySupported()) return;
    let live = true;
    supabase.auth.passkey.list()
      .then(({ data, error }) => { if (live && !error && !data?.length) setPasskey('offer'); })
      .catch(() => { /* no offer if we can't tell */ });
    return () => { live = false; };
  }, [showSignedInConfirm, signedInMethod, isPasskeySupported]);

  const addPasskey = async () => {
    setPasskeyError(null);
    setPasskey('busy');
    const res = await registerPasskey();
    if (res.error) {
      setPasskeyError(res.error);
      setPasskey('offer');
    } else {
      audioManager.playSfx('reveal', 0.6);
      setPasskey('added');
    }
  };

  const autoDismissTimerRef = useRef<number | null>(null);

  const handleClose = () => {
    if (autoDismissTimerRef.current) {
      clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }
    audioManager.playSfx('gold_get', 0.5);
    setShowSignedInConfirm(false);
  };

  useEffect(() => {
    if (!showSignedInConfirm) return;
    audioManager.playSfx('reward_claim', 0.5);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (autoDismissTimerRef.current) {
        clearTimeout(autoDismissTimerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSignedInConfirm, signedInAlias]);

  // Close by itself after 7 seconds, but never while a passkey is on offer.
  useEffect(() => {
    if (!showSignedInConfirm || passkey !== 'hidden') return;
    autoDismissTimerRef.current = window.setTimeout(handleClose, 7000);
    return () => { if (autoDismissTimerRef.current) clearTimeout(autoDismissTimerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSignedInConfirm, passkey]);

  // Derive display method and badge colors
  const activeMethod = signedInMethod || (user?.email ? 'email' : 'wallet');
  const methodConfig = {
    email: {
      label: 'Email',
      icon: Mail,
      accent: '#FF1493',
      identifier: signedInEmail || user?.email || null,
    },
    wallet: {
      label: 'BASE SMART WALLET',
      icon: Wallet,
      accent: '#39FF14',
      identifier: user?.user_metadata?.wallet_address 
        ? `${user.user_metadata.wallet_address.slice(0, 6)}…${user.user_metadata.wallet_address.slice(-4)}`
        : null,
    },
    passkey: {
      label: 'BIOMETRIC PASSKEY',
      icon: Fingerprint,
      accent: '#00E5FF',
      identifier: user?.email ? `Linked: ${user.email}` : 'WebAuthn Certified',
    },
    github: {
      label: 'GITHUB OAUTH',
      icon: Github,
      accent: '#A855F7',
      identifier: user?.user_metadata?.user_name ? `@${user.user_metadata.user_name}` : null,
    },
  }[activeMethod] || {
    label: 'SOVEREIGN IDENTITY',
    icon: Sparkles,
    accent: '#FFD700',
    identifier: null,
  };

  const MethodIcon = methodConfig.icon;

  return (
    <AnimatePresence>
      {showSignedInConfirm && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[280] flex items-center justify-center p-4 bg-black/90 backdrop-blur-xl"
          onClick={handleClose}
        >
          <motion.div
            initial={{ scale: 0.9, y: 24, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.9, y: 24, opacity: 0 }}
            transition={{ type: 'spring', damping: 24, stiffness: 300 }}
            className="relative w-full max-w-md overflow-hidden border border-[#39FF14]/40 bg-[#09080c] shadow-[0_0_80px_rgba(57,255,20,0.18),0_25px_60px_rgba(0,0,0,0.95)]"
            style={{
              clipPath: 'polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 14px 100%, 0 calc(100% - 14px))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Multi-Tone Cyber Stripe */}
            <div className="h-[3px] w-full bg-gradient-to-r from-[#39FF14] via-[#FFD700] via-[#FF1493] to-[#00E5FF]" />

            <div className="p-8 flex flex-col items-center text-center">
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', damping: 12, stiffness: 260, delay: 0.1 }}
                className="w-16 h-16 rounded-full bg-[#39FF14]/10 border-2 border-[#39FF14] flex items-center justify-center mb-4 relative"
              >
                <BadgeCheck size={34} className="text-[#39FF14]" />
                <div className="absolute inset-0 rounded-full border border-[#39FF14]/40 animate-ping" />
              </motion.div>

              {/* Protocol Method Badge */}
              <div 
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-sm border font-mono text-[9px] uppercase tracking-[0.25em] font-extrabold mb-2"
                style={{
                  background: `${methodConfig.accent}15`,
                  borderColor: `${methodConfig.accent}40`,
                  color: methodConfig.accent,
                }}
              >
                <MethodIcon size={11} />
                <span>{methodConfig.label}</span>
              </div>

              <h2 className="text-2xl md:text-3xl font-black uppercase tracking-tight text-white font-display mb-2">
                You're signed in
              </h2>

              <p className="font-mono text-sm text-white/80 mb-2">
                Playing as{' '}
                <span className="text-[#FFD700] font-black">
                  {signedInAlias?.startsWith('@') ? signedInAlias : `@${signedInAlias ?? 'PILOT'}`}
                </span>
              </p>

              {methodConfig.identifier && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white/5 border border-white/10 rounded font-mono text-[10px] text-zinc-300 mb-3">
                  <span className="text-white font-bold">{methodConfig.identifier}</span>
                </div>
              )}

              <p className="font-mono text-[11px] text-white/50 leading-relaxed mb-6 max-w-xs">
                Your cards, streaks, unlocked audio and leaderboard rank are saved to this account.
              </p>

              {passkey !== 'hidden' && (
                <div className="w-full mb-3 p-4 border border-[#00E5FF]/40 bg-[#00E5FF]/[0.06] text-left">
                  <p className="font-mono text-xs text-white leading-relaxed">
                    {passkey === 'added'
                      ? 'Passkey added. Next time, sign in with one tap.'
                      : 'Skip the code next time. Sign in with your face, fingerprint or device PIN.'}
                  </p>
                  {passkeyError && <p role="alert" className="font-mono text-xs text-red-300 mt-2">{passkeyError}</p>}
                  {passkey !== 'added' && (
                    <button
                      type="button"
                      disabled={passkey === 'busy'}
                      onClick={() => void addPasskey()}
                      className="mt-3 w-full min-h-12 flex items-center justify-center gap-2 bg-[#00E5FF] hover:bg-[#5cf0ff] text-black font-black uppercase text-sm tracking-wider disabled:opacity-50 cursor-pointer"
                    >
                      <Fingerprint size={18} />
                      {passkey === 'busy' ? 'Waiting for your device…' : 'Add a passkey'}
                    </button>
                  )}
                </div>
              )}

              <button
                onClick={handleClose}
                className={passkey === 'offer' || passkey === 'busy'
                  ? 'w-full min-h-11 font-mono text-xs text-zinc-300 hover:text-white underline underline-offset-4 flex justify-center items-center cursor-pointer'
                  : 'w-full py-3.5 bg-[#39FF14] hover:bg-[#4dff2c] text-black font-black uppercase tracking-widest border-2 border-black shadow-[3px_3px_0_#000] transition-all flex justify-center items-center gap-2 cursor-pointer text-xs'}
              >
                <span>{passkey === 'offer' || passkey === 'busy' ? 'Not now' : 'Keep playing'}</span>
                {(passkey === 'hidden' || passkey === 'added') && <ArrowRight size={16} />}
              </button>

              {/* Progress Countdown Bar */}
              {passkey === 'hidden' && <div className="w-full h-1 bg-white/5 mt-4 overflow-hidden rounded-full">
                <motion.div
                  initial={{ width: '100%' }}
                  animate={{ width: '0%' }}
                  transition={{ duration: 7, ease: 'linear' }}
                  className="h-full bg-gradient-to-r from-[#39FF14] to-[#00E5FF]"
                />
              </div>}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
