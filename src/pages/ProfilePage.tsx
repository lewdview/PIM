/**
 * ProfilePage.tsx — Award-Winning Identity Hub (user.th3scr1b3.art)
 *
 * Visual DNA: Apple Music × Monument Valley × Arcane × Persona 5.
 * Synchronizes identity across all th3scr1b3 subdomains.
 *
 * Features:
 * - Museum exhibit aesthetic matching the Hero Landing Page.
 * - Dynamic Artwork Palette extraction & ambient shader light beams.
 * - Interactive 3D Collector Sovereign Card with mouse tilt & spinning vinyl disc.
 * - Live Collector Stats: Cards Owned, Shards Balance, Packs Opened, Sovereign Score.
 * - 365 Collection Heatmap Preview.
 * - Ecosystem Orbit Node Hub.
 * - Centralized audioManager sound FX triggers.
 */

import { useEffect, useState, useRef, useMemo } from 'react';
import { Link, useLocation } from 'wouter';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Fingerprint, RefreshCw, LogOut, Layers, ArrowUpRight,
  Shield, Zap, User, ExternalLink, Sparkles, Award, Play, Disc, Lock, KeyRound, Copy, Eye, EyeOff, AlertTriangle, Check, Download, Camera, Loader2
} from 'lucide-react';
import IdentitySetup from '../components/IdentitySetup';
import { useAuthStore } from '../store/useAuthStore';
import VaultLoadNotice from '../components/VaultLoadNotice';
import { useVaultStore } from '../store/useVaultStore';
import { supabase } from '../services/supabaseClient';
import { Wallet as EthersWallet } from 'ethers';
import { WALLET_FOR_NEW_PLAYERS } from '../lib/features';
import { getFeaturedDay, formatDate } from '../utils/dayCalc';
import { extractPalette, getFallbackPalette, type ExtractedPalette } from '../utils/extractPalette';
import { audioManager } from '../game/audio';
import { getIdenticon } from '../utils/identicon';
import { uploadAvatar, validateAvatarFile } from '../utils/avatarUpload';
import '../styles/ProfilePage.css';
import '../styles/HeroLandingPage.css';
import HoloSheen from '../components/HoloSheen';
import { useHoloTilt } from '../hooks/useHoloTilt';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Constants
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function shortenAddress(addr: string) {
  if (addr.startsWith('0x') && addr.length === 42) {
    return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
  }
  return addr;
}

function providerLabel(p: string | undefined): string {
  if (!p) return 'Unknown';
  if (p === 'email') return 'Email';
  if (p === 'github') return 'GitHub OAuth';
  if (p === 'anonymous') return 'Guest Wallet';
  return p.charAt(0).toUpperCase() + p.slice(1);
}

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// MAIN COMPONENT
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export default function ProfilePage() {
  const { user, signOut, registerPasskey, ensureProfileAndWallet, isPasskeySupported, signInWithPrivateKey } = useAuthStore();
  const isAnonymous = user?.is_anonymous ?? false;
  const { collection, tokenBalance, totalPulls, streakCount, loadVaultData, hasLoadedData, loadFailed, username, avatarUrl: vaultAvatarUrl } = useVaultStore();
  const [, navigate] = useLocation();
  // A zero here reads as "your cards are gone", so nothing is counted until it has loaded.
  const stat = (n: number | undefined) => (n || hasLoadedData ? n || 0 : loadFailed ? '?' : '…');

  const currentDay = getFeaturedDay();
  const [displayName, setDisplayName] = useState('');
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [profileAvatarUrl, setProfileAvatarUrl] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [palette, setPalette] = useState<ExtractedPalette>(getFallbackPalette());
  const [topCoverArt, setTopCoverArt] = useState<string>('/screenshots/06_rhythm_gameplay.png');
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [passkeyFeedback, setPasskeyFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Key Import / Load by Key states
  const [showKeyImport, setShowKeyImport] = useState(false);
  const [importKeyInput, setImportKeyInput] = useState('');
  const [showImportPkey, setShowImportPkey] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Ephemeral wallet keys — shown only when this session runs on the
  // browser-generated ephemeral wallet (th3vault_is_ephemeral_wallet).
  const [ephemeralKeys, setEphemeralKeys] = useState<{ address: string; pkey: string } | null>(null);
  const [showPkey, setShowPkey] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const handleImportKey = async () => {
    if (!importKeyInput.trim()) return;
    setImportLoading(true);
    setImportFeedback(null);
    try {
      const res = await signInWithPrivateKey(importKeyInput.trim());
      if (res.error) {
        setImportFeedback({ type: 'error', message: res.error });
      } else {
        audioManager.playSfx('gold_get', 0.6);
        setImportFeedback({ type: 'success', message: 'Wallet restored.' });
        setImportKeyInput('');
        setShowKeyImport(false);
      }
    } catch (err: any) {
      setImportFeedback({ type: 'error', message: err?.message || 'Failed to import key' });
    } finally {
      setImportLoading(false);
    }
  };

  useEffect(() => {
    if (!user) {
      setEphemeralKeys(null);
      return;
    }
    try {
      const isEphemeral = localStorage.getItem('th3vault_is_ephemeral_wallet') === 'true';
      const pkey =
        localStorage.getItem(`th3vault_ephemeral_wallet_pkey_${user.id}`) ||
        localStorage.getItem('th3vault_ephemeral_wallet_pkey');
      if (isEphemeral && pkey) {
        const w = new EthersWallet(pkey);
        setEphemeralKeys({ address: w.address, pkey });
      } else {
        setEphemeralKeys(null);
      }
    } catch {
      setEphemeralKeys(null);
    }
    setShowPkey(false);
  }, [user]);

  const copyField = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedField(field);
    window.setTimeout(() => setCopiedField((f) => (f === field ? null : f)), 1800);
  };

  // 3D Perspective Card Tilt
  const cardRef = useRef<HTMLDivElement>(null);
  const sheenRef = useRef<HTMLDivElement>(null);
  useHoloTilt(cardRef, sheenRef, { maxTilt: 14, idle: true, lift: 18 });

  // Fetch today's song artwork for dynamic palette
  useEffect(() => {
    fetch('/data/song_catalog.json')
      .then(r => r.json())
      .then(data => {
        const todaySong = data.find((s: any) => s.day === currentDay) || data[data.length - 1];
        if (todaySong?.coverArt) {
          setTopCoverArt(todaySong.coverArt);
          extractPalette(todaySong.coverArt).then(setPalette).catch(() => {});
        }
      })
      .catch(console.error);
  }, [currentDay]);

  // Load user profile
  useEffect(() => {
    if (!user) {
      setLoadingProfile(false);
      return;
    }
    supabase
      .from('profiles')
      .select('display_name, avatar_url')
      .eq('id', user.id)
      .single()
      .then(({ data }) => {
        if (data?.display_name) setDisplayName(data.display_name);
        setProfileAvatarUrl(data?.avatar_url || null);
        setLoadingProfile(false);
      });
  }, [user]);

  const provider = user?.app_metadata?.provider as string | undefined;
  const walletAddr = user?.user_metadata?.wallet as string | undefined;
  // The profile row is the source of truth; auth metadata covers OAuth photos
  // for players who never uploaded their own.
  const avatarUrl =
    profileAvatarUrl ||
    vaultAvatarUrl ||
    (user?.user_metadata?.avatar_url as string | undefined) ||
    null;
  const identicon = getIdenticon(user?.id || 'anon', displayName || username || null);

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;

    const invalid = validateAvatarFile(file);
    if (invalid) {
      setAvatarError(invalid);
      return;
    }

    setAvatarUploading(true);
    setAvatarError(null);
    try {
      const url = await uploadAvatar(user.id, file);
      const { error } = await supabase
        .from('profiles')
        .update({ avatar_url: url })
        .eq('id', user.id);
      if (error) throw error;
      await supabase.auth.updateUser({ data: { avatar_url: url } }).catch(() => {});
      setProfileAvatarUrl(url);
      useVaultStore.setState({ avatarUrl: url });
      audioManager.playSfx('gold_get', 0.5);
    } catch (err: any) {
      console.error('[Profile] Avatar upload failed', err);
      setAvatarError(err?.message || 'Upload failed. Try again.');
    } finally {
      setAvatarUploading(false);
    }
  };

  const identityDisplay =
    displayName ||
    (walletAddr ? shortenAddress(walletAddr) : '') ||
    user?.email?.split('@')[0] ||
    user?.id?.slice(0, 12) ||
    'SOVEREIGN SCRIBE';

  const rootStyle = useMemo(
    () =>
      ({
        '--palette-dominant': palette.dominant.hex,
        '--palette-secondary': palette.secondary.hex,
        '--palette-accent': palette.accent.hex,
        '--palette-muted': palette.muted.hex,
        '--palette-dark': palette.dark.hex,
      }) as React.CSSProperties,
    [palette]
  );

  return (
    <div className="profile-page" style={rootStyle}>
      {/* Noise Texture & Shader Beams */}
      <div className="hero-noise-overlay" />
      <div className="hero-ambient-beams">
        <div className="hero-beam-1" />
        <div className="hero-beam-2" />
        <div className="hero-beam-3" />
      </div>

      <div className="profile-container">

        {/* ═══════════ SECTION 1 : HERO IDENTITY PEDESTAL ═══════════ */}
        <section className="profile-hero-pedestal">
          <motion.div
            className="profile-card-3d-wrap"
            initial={{ opacity: 0, y: 35 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1, ease: EASE_OUT }}
          >
            <div ref={cardRef} className="profile-card-3d-tilt holo-tilt">
            <div className="hero-drop-glow" />

            {/* Spinning Holographic Vinyl Disc */}
            <div className="hero-vinyl-disc playing">
              <div
                className="hero-vinyl-label"
                style={{ backgroundImage: `url(${topCoverArt})` }}
              />
            </div>

            {/* Front Card */}
            <div className="profile-card-3d-card">
              <HoloSheen ref={sheenRef} variant="prism" tint="var(--palette-accent)" foilZ={1} glareZ={5} />
              <div className="hero-specular-glare" />

              <div className="profile-avatar-frame">
                {avatarUrl ? (
                  <img src={avatarUrl} alt="Passport photo" className="profile-avatar-img" />
                ) : (
                  <div
                    className="w-full h-full rounded-full flex items-center justify-center"
                    style={{ background: user ? identicon.bgColor : '#0d0d14' }}
                  >
                    {user ? (
                      <span className="profile-avatar-initials">{identicon.initials}</span>
                    ) : (
                      <User size={32} className="text-white/40" />
                    )}
                  </div>
                )}

                {user && (
                  <>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      className="hidden"
                      accept=".jpg,.jpeg,.png,.webp"
                      onChange={handleAvatarChange}
                    />
                    <button
                      type="button"
                      className={`profile-avatar-edit${avatarUploading ? ' is-busy' : ''}`}
                      onClick={() => {
                        audioManager.playSfx('tap_nav', 0.3);
                        avatarInputRef.current?.click();
                      }}
                      disabled={avatarUploading}
                      title={avatarUrl ? 'Change passport photo' : 'Add passport photo'}
                      aria-label={avatarUrl ? 'Change passport photo' : 'Add passport photo'}
                    >
                      {avatarUploading ? <Loader2 size={22} className="animate-spin" /> : <Camera size={22} />}
                    </button>
                  </>
                )}
              </div>

              <div>
                <span className="font-mono text-[9px] text-[#00E5FF] uppercase font-bold tracking-[0.25em] block mb-1">
                  YOUR 365 // PERSONAL IDENTITY
                </span>
                <h1 className="profile-identity-title">
                  {loadingProfile ? '…' : identityDisplay}
                </h1>
                <p className="profile-identity-sub">
                  {isAnonymous ? 'GUEST SESSION // EPHEMERAL PASS' : 'SOVEREIGN IDENTITY // VERIFIED'}
                </p>

                <div className="profile-badge-row">
                  <span className="profile-badge-tag">{providerLabel(provider)}</span>
                  {walletAddr && <span className="profile-badge-tag">{shortenAddress(walletAddr)}</span>}
                  <span className="profile-badge-tag text-[#39FF14]">Day {currentDay} Active</span>
                </div>
                {avatarError && (
                  <p className="font-mono text-[10px] text-[#ff3800] mt-2">{avatarError}</p>
                )}
              </div>

              <div className="font-mono text-[9px] text-white/30 tracking-widest uppercase">
                YOUR 365 // SOVEREIGN PASSPORT
              </div>
            </div>
            </div>
          </motion.div>

          {/* Action Row */}
          <div className="profile-actions-row">
            <Link
              to="/vault/collection"
              className="profile-btn-primary"
              onClick={() => audioManager.playSfx('select_start_song', 0.4)}
            >
              <Layers size={16} /> My Vault Collection
            </Link>

            <Link
              to="/campaign"
              className="profile-btn-secondary"
              onClick={() => audioManager.playSfx('tap_nav', 0.3)}
            >
              <Award size={14} /> My 365 Journey
            </Link>

            <button
              onClick={() => {
                audioManager.playSfx('tap_nav', 0.3);
                if (loadVaultData) loadVaultData(true);
              }}
              className="profile-btn-secondary"
              title="Refresh Vault Data"
            >
              <RefreshCw size={14} /> Refresh
            </button>

            {user && (
              <button
                onClick={() => {
                  audioManager.playSfx('back', 0.3);
                  signOut();
                  navigate('/');
                }}
                className="profile-btn-secondary"
                title="Sign out"
              >
                <LogOut size={14} /> Sign Out
              </button>
            )}
          </div>
        </section>

        {/* ═══════════ SECTION 1.5 : CREATE YOUR PIM ID ═══════════ */}
        {((hasLoadedData && !username) || isAnonymous) && (
          <section className="profile-glass-panel border-l-4 border-[#E5B800] mt-6 mb-6">
            <div className="profile-panel-header text-[#E5B800]">
              <Sparkles size={18} /> {isAnonymous ? "PRESERVE YOUR 365 PROGRESS" : "LOCK IN YOUR PILOT @USERNAME"}
            </div>
            <p className="font-mono text-xs text-white/70 leading-relaxed mb-4">
              {isAnonymous
                ? "You're playing as a guest. Sign in with your email to keep your cards, medals and streaks."
                : "Choose your unique pilot @username and profile avatar to record and broadcast scores on competitive leaderboards."}
            </p>
            <IdentitySetup compact onComplete={() => { if (loadVaultData) loadVaultData(true); }} />
          </section>
        )}

        {/* ═══════════ SECTION 2 : LIVE COLLECTOR STATS ═══════════ */}
        <section>
          <VaultLoadNotice />
          <div className="profile-stats-grid">
            <div className="profile-stat-card" onMouseEnter={() => audioManager.playSfx('tap_nav', 0.15)}>
              <span className="profile-stat-val">{stat(collection?.length)}</span>
              <span className="profile-stat-lbl">Cards Collected</span>
            </div>

            <div className="profile-stat-card" onMouseEnter={() => audioManager.playSfx('tap_nav', 0.15)}>
              <span className="profile-stat-val">{stat(tokenBalance)}</span>
              <span className="profile-stat-lbl">V⚡ Tokens</span>
            </div>

            <div className="profile-stat-card" onMouseEnter={() => audioManager.playSfx('tap_nav', 0.15)}>
              <span className="profile-stat-val">{stat(totalPulls)}</span>
              <span className="profile-stat-lbl">Packs Opened</span>
            </div>

            <div className="profile-stat-card" onMouseEnter={() => audioManager.playSfx('tap_nav', 0.15)}>
              <span className="profile-stat-val">{stat(streakCount)}</span>
              <span className="profile-stat-lbl">Daily Streak</span>
            </div>
          </div>
        </section>

        {/* ═══════════ SECTION 3 : IDENTITY MATRIX DETAILS ═══════════ */}
        <section className="profile-glass-panel">
          <div className="profile-panel-header">
            <Fingerprint size={18} /> Identity Matrix
          </div>

          <div className="flex flex-col gap-3 font-mono text-xs">
            {displayName && (
              <div className="flex justify-between items-center py-2 border-b border-white/5">
                <span className="text-white/40 uppercase tracking-wider">Alias</span>
                <span className="text-white font-bold">{displayName}</span>
              </div>
            )}

            {user?.email && (
              <div className="flex justify-between items-center py-2 border-b border-white/5">
                <span className="text-white/40 uppercase tracking-wider">Email</span>
                <span className="text-white font-bold">{user.email}</span>
              </div>
            )}

            {walletAddr && (
              <div className="flex justify-between items-center py-2 border-b border-white/5">
                <span className="text-white/40 uppercase tracking-wider">Wallet</span>
                <span className="text-[#00E5FF] font-bold font-mono">{walletAddr}</span>
              </div>
            )}

            <div className="flex justify-between items-center py-2 border-b border-white/5">
              <span className="text-white/40 uppercase tracking-wider">Authentication</span>
              <span className="text-white font-bold">{providerLabel(provider)}</span>
            </div>

            <div className="flex justify-between items-center py-2 border-b border-white/5">
              <span className="text-white/40 uppercase tracking-wider">Session ID</span>
              <span className="text-white/40 font-mono text-[10px]">{user?.id || 'ANONYMOUS'}</span>
            </div>

            {/* Passkey Biometric Security Row */}
            <div className="pt-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <span className="text-white font-bold block text-xs">Biometric Passkey</span>
                  <span className="text-white/40 text-[10px]">
                    {isPasskeySupported()
                      ? 'Secure this device with Touch ID / Face ID'
                      : 'WebAuthn not supported on this browser'}
                  </span>
                </div>

                <button
                  onClick={async () => {
                    audioManager.playSfx('tap_nav', 0.3);
                    if (isAnonymous || !user?.email) {
                      useAuthStore.getState().setShowAuthModal(true);
                      return;
                    }
                    setPasskeyLoading(true);
                    setPasskeyFeedback(null);
                    const res = await registerPasskey();
                    if (res.error) {
                      setPasskeyFeedback({ type: 'error', message: res.error });
                    } else {
                      audioManager.playSfx('reward_claim', 0.5);
                      setPasskeyFeedback({
                        type: 'success',
                        message: 'Passkey added. Next time, sign in with one tap.',
                      });
                    }
                    setPasskeyLoading(false);
                  }}
                  disabled={passkeyLoading || !isPasskeySupported()}
                  className="px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider bg-[#00E5FF]/10 border border-[#00E5FF]/30 text-[#00E5FF] hover:bg-[#00E5FF]/20 transition-all flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  <Fingerprint size={12} />
                  {passkeyLoading ? 'Enrolling...' : 'Create & Link Passkey'}
                </button>
              </div>

              {passkeyFeedback && (
                <div
                  className={`mt-2 p-2 font-mono text-[10px] rounded border ${
                    passkeyFeedback.type === 'success'
                      ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-400'
                      : 'bg-red-950/30 border-red-500/30 text-red-400'
                  }`}
                >
                  {passkeyFeedback.message}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ═══════════ SECTION 4 : SOVEREIGN WALLET KEYS & BACKUP ═══════════ */}
        {(WALLET_FOR_NEW_PLAYERS || walletAddr || ephemeralKeys) && <section className="profile-glass-panel border-l-4 border-[#00E5FF] mt-6">
          <div className="flex items-center justify-between profile-panel-header text-[#00E5FF]">
            <span className="flex items-center gap-2">
              <KeyRound size={18} /> Wallet Keys & Backup
            </span>
            <button
              onClick={() => {
                audioManager.playSfx('tap_nav', 0.2);
                setShowKeyImport(prev => !prev);
                setImportFeedback(null);
              }}
              className="text-[10px] font-mono uppercase tracking-wider text-[#00E5FF] hover:text-white px-2.5 py-1 border border-[#00E5FF]/40 hover:border-[#00E5FF] bg-[#00E5FF]/10 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Download size={12} />
              <span>{showKeyImport ? 'Cancel Import' : 'Load by Key'}</span>
            </button>
          </div>

          {/* Key Import Form (Load by Keys) */}
          {showKeyImport && (
            <div className="p-4 mb-4 bg-black/60 border border-[#00E5FF]/40 space-y-3">
              <div className="flex items-center gap-2 text-[#00E5FF] font-mono text-[11px] font-bold uppercase tracking-wider">
                <Download size={14} />
                <span>Restore From a Saved Key</span>
              </div>
              <p className="font-mono text-[10px] text-zinc-400 leading-relaxed">
                Paste your 64-character private key (with or without 0x) to restore your wallet and everything in it.
              </p>
              <div className="relative">
                <input
                  type={showImportPkey ? 'text' : 'password'}
                  value={importKeyInput}
                  onChange={e => setImportKeyInput(e.target.value)}
                  placeholder="0x... (64 hex characters)"
                  className="w-full pl-3 pr-10 py-2.5 bg-black/80 border border-white/20 text-white font-mono text-xs focus:outline-none focus:border-[#00E5FF] transition-colors rounded-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowImportPkey(!showImportPkey)}
                  className="absolute right-3 top-3 text-zinc-500 hover:text-white transition-colors cursor-pointer"
                >
                  {showImportPkey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleImportKey}
                  disabled={importLoading || !importKeyInput.trim()}
                  className="py-2.5 px-4 bg-[#00E5FF] hover:bg-[#33ebff] text-black font-black uppercase text-xs tracking-wider transition-all disabled:opacity-50 cursor-pointer shadow-[0_0_15px_rgba(0,229,255,0.3)] flex items-center gap-2"
                >
                  {importLoading ? <RefreshCw size={14} className="animate-spin" /> : <KeyRound size={14} />}
                  <span>{importLoading ? 'Restoring Identity...' : 'Restore Identity via Key'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowKeyImport(false);
                    setImportFeedback(null);
                  }}
                  className="py-2.5 px-3 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white font-mono text-xs uppercase tracking-wider transition-all cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {importFeedback && (
            <div
              className={`p-3 mb-4 font-mono text-[11px] leading-relaxed border ${
                importFeedback.type === 'success'
                  ? 'bg-[#39FF14]/10 border-[#39FF14]/30 text-[#39FF14]'
                  : 'bg-[#ff3800]/10 border-[#ff3800]/30 text-[#ff3800]'
              }`}
            >
              {importFeedback.message}
            </div>
          )}

          {ephemeralKeys ? (
            <>
              <div className="flex items-start gap-2 p-3 mb-4 bg-[#ff3800]/10 border border-[#ff3800]/30 font-mono text-[10px] text-[#ff9a7a] leading-relaxed">
                <AlertTriangle size={14} className="shrink-0 mt-[1px] text-[#ff3800]" />
                <span>
                  This wallet was generated in this browser and lives <strong className="text-white">only here</strong>.
                  Anyone holding the private key controls the wallet and everything in it.
                  Back it up now — or lock in a permanent identity above to preserve your cards.
                </span>
              </div>

              <div className="flex flex-col gap-3 font-mono text-xs">
                <div className="flex justify-between items-center gap-3 py-2 border-b border-white/5">
                  <span className="text-white/40 uppercase tracking-wider shrink-0">Public Address</span>
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-[#00E5FF] font-bold font-mono text-[10px] break-all text-right">{ephemeralKeys.address}</span>
                    <button
                      onClick={() => copyField('address', ephemeralKeys.address)}
                      className="shrink-0 p-1.5 border border-white/15 text-white/60 hover:text-white hover:border-white/40 transition-all cursor-pointer"
                      title="Copy address"
                    >
                      {copiedField === 'address' ? <Check size={12} className="text-[#39FF14]" /> : <Copy size={12} />}
                    </button>
                  </span>
                </div>

                <div className="flex justify-between items-center gap-3 py-2">
                  <span className="text-white/40 uppercase tracking-wider shrink-0">Private Key</span>
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-white/80 font-mono text-[10px] break-all text-right">
                      {showPkey ? ephemeralKeys.pkey : '•'.repeat(48)}
                    </span>
                    <button
                      onClick={() => {
                        audioManager.playSfx('tap_nav', 0.3);
                        setShowPkey((v) => !v);
                      }}
                      className="shrink-0 p-1.5 border border-white/15 text-white/60 hover:text-white hover:border-white/40 transition-all cursor-pointer"
                      title={showPkey ? 'Hide private key' : 'Reveal private key'}
                    >
                      {showPkey ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                    {showPkey && (
                      <button
                        onClick={() => copyField('pkey', ephemeralKeys.pkey)}
                        className="shrink-0 p-1.5 border border-white/15 text-white/60 hover:text-white hover:border-white/40 transition-all cursor-pointer"
                        title="Copy private key"
                      >
                        {copiedField === 'pkey' ? <Check size={12} className="text-[#39FF14]" /> : <Copy size={12} />}
                      </button>
                    )}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div className="font-mono text-xs text-zinc-400 space-y-2 py-2">
              <p className="text-[11px] leading-relaxed">
                No temporary wallet in this browser. If you saved your private key, use <strong className="text-[#00E5FF]">"Load by Key"</strong> above to restore your session.
              </p>
            </div>
          )}
        </section>}

      </div>
    </div>
  );
}
