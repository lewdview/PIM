import { useEffect, useId, useState, type FormEvent } from 'react';
import { ArrowRight, Key, Mail } from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore';
import { audioManager } from '../game/audio';

interface EmailCodeFormProps {
  /** Runs once the code checks out and the player is signed in. */
  onSignedIn: () => void;
  submitLabel?: string;
  /** Tells the parent when the code step is showing. */
  onCodeStep?: (showing: boolean) => void;
}

const RESEND_SECONDS = 45;

/** Email → code → signed in. Used by the sign-in window and the save-your-run screen. */
export default function EmailCodeForm({ onSignedIn, submitLabel = 'Email me a code', onCodeStep }: EmailCodeFormProps) {
  const sendCode = useAuthStore((s) => s.signInWithMagicLink);
  const verifyCode = useAuthStore((s) => s.verifyEmailOtp);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const id = useId();

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => { onCodeStep?.(sent); }, [sent, onCodeStep]);

  const run = async (action: () => Promise<{ error: string | null }>, done: () => void) => {
    setError(null);
    setBusy(true);
    audioManager.playSfx('menu_confirm', 0.5);
    try {
      const res = await action();
      if (res.error) {
        setError(res.error);
        audioManager.playSfx('error', 0.5);
      } else {
        audioManager.playSfx('gold_get', 0.5);
        done();
      }
    } catch (err: any) {
      setError(err?.message || 'Something went wrong. Try again.');
      audioManager.playSfx('error', 0.5);
    } finally {
      setBusy(false);
    }
  };

  const send = () => run(() => sendCode(email.trim()), () => {
    setSent(true);
    setCode('');
    setCooldown(RESEND_SECONDS);
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (sent) void run(() => verifyCode(email.trim(), code), onSignedIn);
    else void send();
  };

  const field = 'w-full pl-10 pr-4 py-3 bg-black/60 border border-white/25 text-white font-mono text-base focus:outline-none rounded-sm';

  return (
    <form onSubmit={submit} className="w-full space-y-3 text-left" aria-busy={busy}>
      {sent ? (
        <>
          <p className="font-mono text-xs text-zinc-300 leading-relaxed">
            We sent a code to <strong className="text-white break-all">{email.trim()}</strong>. It can take a minute, and it may land in spam.
          </p>
          <label htmlFor={`${id}-code`} className="block font-mono text-xs text-zinc-300">Code</label>
          <div className="relative">
            <Key className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
            <input
              id={`${id}-code`}
              key="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={10}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className={`${field} tracking-[0.3em] focus:border-[#39FF14]`}
            />
          </div>
        </>
      ) : (
        <>
          <label htmlFor={`${id}-email`} className="block font-mono text-xs text-zinc-300">Email</label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
            <input
              id={`${id}-email`}
              key="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className={`${field} focus:border-[#FF1493]`}
            />
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="font-mono text-xs text-red-300 bg-red-950/40 border border-red-500/40 px-3 py-2 rounded-sm">{error}</p>
      )}

      <button
        type="submit"
        disabled={busy || (sent ? code.length < 6 : !email.includes('@'))}
        className={`w-full min-h-12 px-4 flex items-center justify-center gap-2 font-black uppercase text-sm tracking-wider text-black transition-all active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${sent ? 'bg-[#39FF14] hover:bg-[#5cff3d]' : 'bg-[#FF1493] hover:bg-[#ff3ba6]'}`}
        style={{ clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)' }}
      >
        {busy ? (sent ? 'Checking…' : 'Sending…') : (sent ? 'Sign in' : submitLabel)}
        {!busy && <ArrowRight size={16} />}
      </button>

      {sent && (
        <div className="flex justify-between gap-2 font-mono text-xs">
          <button type="button" onClick={() => { setSent(false); setError(null); }} className="min-h-11 text-zinc-300 hover:text-white underline underline-offset-4 cursor-pointer">
            Change email
          </button>
          <button type="button" disabled={busy || cooldown > 0} onClick={() => void send()} className="min-h-11 text-zinc-300 hover:text-white underline underline-offset-4 disabled:no-underline disabled:text-zinc-500 cursor-pointer">
            {cooldown > 0 ? `Send again in ${cooldown}s` : 'Send a new code'}
          </button>
        </div>
      )}
    </form>
  );
}
