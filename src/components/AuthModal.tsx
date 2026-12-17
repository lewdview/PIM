import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronLeft, Fingerprint, KeyRound, Wallet, X } from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore';
import { audioManager } from '../game/audio';
import EmailCodeForm from './EmailCodeForm';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Sign-in: an emailed code, or a passkey once one is set up. Wallets stay available to the
 * players who already use one, behind "Used a wallet before?" (see lib/features.ts).
 */
export default function AuthModal({ isOpen, onClose }: AuthModalProps) {
  return (
    <AnimatePresence>
      {isOpen && <AuthWindow onClose={onClose} />}
    </AnimatePresence>
  );
}

function AuthWindow({ onClose }: { onClose: () => void }) {
  const { user, authModalTab, signInWithPasskey, signInWithWallet, signInWithPrivateKey, isPasskeySupported } = useAuthStore();
  const [view, setView] = useState<'main' | 'wallet'>(authModalTab === 'web3' ? 'wallet' : 'main');
  const [busy, setBusy] = useState<'passkey' | 'wallet' | 'key' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [codeStep, setCodeStep] = useState(false);
  const [walletKey, setWalletKey] = useState('');
  const isGuest = !!user?.is_anonymous;

  useEffect(() => {
    useAuthStore.setState({ error: null });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (which: NonNullable<typeof busy>, action: () => Promise<{ error: string | null }>) => {
    setError(null);
    setBusy(which);
    audioManager.playSfx('menu_confirm', 0.5);
    try {
      const res = await action();
      if (res?.error) {
        setError(res.error);
        audioManager.playSfx('error', 0.5);
      } else {
        audioManager.playSfx('gold_get', 0.6);
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || 'Sign-in failed. Try again.');
      audioManager.playSfx('error', 0.5);
    } finally {
      setBusy(null);
    }
  };

  const go = (next: typeof view) => {
    audioManager.playSfx('tap_nav', 0.4);
    setError(null);
    setView(next);
  };

  const secondary = 'w-full min-h-12 px-4 flex items-center justify-center gap-2.5 bg-white/5 hover:bg-white/10 border border-white/25 text-white font-bold uppercase text-sm tracking-wider transition-all active:scale-[0.98] disabled:opacity-45 cursor-pointer';

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/90 backdrop-blur-xl overflow-y-auto"
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        initial={{ scale: 0.95, y: 16, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        exit={{ scale: 0.95, y: 16, opacity: 0 }}
        transition={{ type: 'spring', damping: 26, stiffness: 320 }}
        className="relative w-full max-w-md my-auto border border-white/15 bg-[#09080c] shadow-[0_25px_60px_rgba(0,0,0,0.95)]"
        style={{ clipPath: 'polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 14px 100%, 0 calc(100% - 14px))' }}
      >
        <div className="h-[3px] w-full bg-[#FF1493]" />
        <button
          type="button"
          aria-label="Close"
          onClick={() => { audioManager.playSfx('back', 0.4); onClose(); }}
          className="absolute top-4 right-4 w-11 h-11 flex items-center justify-center text-white/70 hover:text-white cursor-pointer z-10"
        >
          <X size={20} />
        </button>

        <div className="p-6 space-y-5">
          {view === 'main' ? (
            <>
              <div className="pr-10">
                <h2 id="auth-title" className="text-2xl font-black uppercase tracking-tight text-white font-display">Sign in</h2>
                <p className="font-mono text-xs text-zinc-300 mt-1.5 leading-relaxed">
                  New here or coming back, it works the same. No password.
                  {isGuest && ' Your scores, cards and sparks come with you.'}
                </p>
              </div>

              <EmailCodeForm onSignedIn={onClose} onCodeStep={setCodeStep} />

              {!codeStep && isPasskeySupported() && (
                <>
                  <div className="flex items-center gap-3 font-mono text-xs text-zinc-400" aria-hidden="true">
                    <span className="flex-1 h-px bg-white/15" />or<span className="flex-1 h-px bg-white/15" />
                  </div>
                  <button type="button" disabled={!!busy} onClick={() => void run('passkey', signInWithPasskey)} className={secondary}>
                    <Fingerprint size={18} className="text-[#00E5FF]" />
                    {busy === 'passkey' ? 'Waiting for your device…' : 'Use my passkey'}
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <div className="pr-10">
                <button type="button" onClick={() => go('main')} className="min-h-11 -ml-1 flex items-center gap-1 font-mono text-xs text-zinc-300 hover:text-white cursor-pointer">
                  <ChevronLeft size={16} /> Back to email
                </button>
                <h2 id="auth-title" className="text-2xl font-black uppercase tracking-tight text-white font-display">Sign in with your wallet</h2>
                <p className="font-mono text-xs text-zinc-300 mt-1.5 leading-relaxed">For accounts that were made with a wallet.</p>
              </div>
              <button type="button" disabled={!!busy} onClick={() => void run('wallet', signInWithWallet)} className={secondary}>
                <Wallet size={18} className="text-[#E5B800]" />
                {busy === 'wallet' ? 'Connecting…' : 'Connect wallet'}
              </button>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run('key', () => signInWithPrivateKey(walletKey.trim())); }}>
                <label htmlFor="auth-wallet-key" className="block font-mono text-xs text-zinc-300">Or paste the private key you saved from PIM</label>
                <input
                  id="auth-wallet-key"
                  type="password"
                  autoComplete="off"
                  value={walletKey}
                  onChange={(e) => setWalletKey(e.target.value)}
                  className="w-full px-4 py-3 bg-black/60 border border-white/25 text-white font-mono text-base focus:outline-none focus:border-[#E5B800] rounded-sm"
                />
                <button type="submit" disabled={!!busy || !walletKey.trim()} className={secondary}>
                  <KeyRound size={18} className="text-[#E5B800]" />
                  {busy === 'key' ? 'Restoring…' : 'Restore account'}
                </button>
              </form>
            </>
          )}

          {error && (
            <p role="alert" className="font-mono text-xs text-red-300 bg-red-950/40 border border-red-500/40 px-3 py-2 rounded-sm">{error}</p>
          )}

          {view === 'main' && !codeStep && (
            <button type="button" onClick={() => go('wallet')} className="w-full min-h-11 font-mono text-xs text-zinc-400 hover:text-white underline underline-offset-4 cursor-pointer">
              Used a wallet before?
            </button>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
