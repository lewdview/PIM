import { isCrawler } from '../utils/crawler';
import { create } from 'zustand';
import type { Session, User } from '@supabase/supabase-js';
import { supabase, SUPABASE_ANON_KEY } from '../services/supabaseClient';
import { linkAnonymousActivity } from '../services/ecosystemActivity';
import { useVaultStore } from './useVaultStore';
import { CoinbaseWalletSDK } from '@coinbase/wallet-sdk';
import { Wallet } from 'ethers';
import { logAnalyticsEvent } from '../services/telemetryService';
import { farcasterService } from '../services/farcasterService';
import { transmission } from './useTransmissionStore';
import { isLaunchPath } from '../utils/launchRoutes';
import { getDayIndex } from '../utils/dayCalc';
import {
  stashGuestSessionForMigration,
  maybeMigrateGuestData,
  maybeMigratePendingGuestCards,
} from '../services/guestMigration';

const BASE_CHAIN_ID_HEX = '0x2105';
const BASE_CHAIN_CONFIG = {
  chainId: BASE_CHAIN_ID_HEX,
  chainName: 'Base Mainnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://mainnet.base.org'],
  blockExplorerUrls: ['https://base.blockscout.com'],
} as const;

/**
 * Normalize errors thrown by wallet providers into actionable messages.
 * Some providers throw malformed internal TypeErrors (e.g. "undefined is not
 * an object (evaluating 'n.error')", or Chrome's "Cannot read properties of
 * undefined (reading 'error')") that are not actionable — surface a
 * useful message instead of the raw provider internals.
 */
const describeWalletError = (err: any): string => {
  if (err?.code === 4001) return 'Request rejected in your wallet.';
  const raw = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!raw || /undefined is not an object|cannot read properties of (undefined|null)|evaluating '[^']*'\s*\)?$/i.test(raw)) {
    return 'The wallet returned an unexpected error. Reconnect your wallet and try again.';
  }
  return raw;
};

/**
 * supabase.functions.invoke() collapses every non-2xx reply into the generic
 * "Edge Function returned a non-2xx status code". Read the response body so
 * the server's actual reason (bad signature, expired nonce, ...) is shown.
 */
const describeEdgeFunctionError = async (error: any): Promise<string | null> => {
  if (!error) return null;
  const res = error.context as Response | undefined;
  if (res && typeof res.text === 'function') {
    try {
      const text = await res.clone().text();
      let detail = text.trim();
      try {
        const body = JSON.parse(text);
        detail = body?.error || body?.message || detail;
      } catch {
        // Not JSON — use the raw text.
      }
      if (detail) return `${detail} (HTTP ${res.status})`;
      return `${error.message} (HTTP ${res.status})`;
    } catch {
      // Body already consumed or unreadable — fall through.
    }
  }
  return error.message ?? null;
};

/**
 * Call auth-smart-wallet with the anon key, never the guest's JWT. Given a
 * guest JWT the function tries to upgrade that anonymous user in place, which
 * fails with "Error updating user" when the wallet already has an account.
 * Wallet sign-in instead always lands on the wallet's own user, and
 * maybeMigrateGuestData() carries the guest's progress over afterwards.
 */
const invokeAuthSmartWallet = (body: { address: string; message: string; signature: unknown; nonce: unknown }) =>
  supabase.functions.invoke('auth-smart-wallet', {
    body,
    headers: { Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
  });

// Placeholder emails auth-smart-wallet assigns to wallet users. The legacy
// domain stays so accounts created before the switch are still recognised.
const SMART_WALLET_EMAIL_DOMAINS = ['@smartwallet.th3scr1b3.art', '@smartwallet.th3vault.art'];

type WalletRequest = {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>;
};

const getAuthRedirectUrl = (): string => {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://pim.th3scr1b3.art';
};

export type AuthModalTab = 'web3' | 'email' | 'github' | 'passkey';
export type SignInMethod = 'email' | 'wallet' | 'passkey' | 'github';

interface AuthState {
  user: User | null;
  session: Session | null;
  status: 'idle' | 'loading' | 'ready';
  error: string | null;
  showArcadeSplash: boolean;
  setShowArcadeSplash: (show: boolean) => void;
  showAuthModal: boolean;
  authModalTab: AuthModalTab;
  setAuthModalTab: (tab: AuthModalTab) => void;
  setShowAuthModal: (show: boolean, tab?: AuthModalTab) => void;
  showIdentityModal: boolean;
  setShowIdentityModal: (show: boolean) => void;
  // "Logged in" confirmation pop shown once per real sign-in (never for
  // anonymous sessions, token refreshes, or profile updates).
  showSignedInConfirm: boolean;
  signedInAlias: string | null;
  signedInMethod: SignInMethod | null;
  signedInEmail: string | null;
  setShowSignedInConfirm: (show: boolean) => void;
  confirmSignIn: (user: User, method?: SignInMethod, aliasOverride?: string) => Promise<void>;
  initialize: () => Promise<void>;
  signInWithWallet: () => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  signInWithEphemeralWallet: () => Promise<{ error: string | null }>;
  signInWithPrivateKey: (privateKey: string) => Promise<{ error: string | null }>;
  signUpWithEmail: (email: string, password: string) => Promise<{ error: string | null; confirmationRequired?: boolean }>;
  signInWithEmail: (email: string, password: string) => Promise<{ error: string | null }>;
  signInWithProvider: (provider: string) => Promise<{ error: string | null }>;
  signInWithMagicLink: (email: string) => Promise<{ error: string | null }>;
  verifyEmailOtp: (email: string, token: string) => Promise<{ error: string | null }>;
  signInWithPasskey: () => Promise<{ error: string | null }>;
  registerPasskey: (email?: string) => Promise<{ error: string | null; data?: any }>;
  isPasskeySupported: () => boolean;
  ensureProfileAndWallet: (user: User) => Promise<void>;
}

let subscribed = false;

const EMAIL_LIMIT_MESSAGE = 'Too many codes sent right now. Wait a few minutes and try again.';

// Adding an email to a guest account and signing in to an existing one send different kinds
// of code, and Supabase only accepts a code when it is checked as the kind it was sent as.
type CodeKind = 'email' | 'email_change';
let lastCodeSent: { email: string; kind: CodeKind } | null = null;

// Session-storage flag bridging OAuth / magic-link redirects: set before the
// browser leaves for the provider, consumed in initialize() on return.
const SIGNIN_CONFIRM_FLAG = 'th3vault_signin_confirm_pending';
// Guards the identity_already_exists → direct-sign-in auto-retry to one attempt
// per tab so a repeated provider failure can't bounce forever.
const OAUTH_RETRY_FLAG = 'th3vault_oauth_retry_done';
const markSignInConfirmPending = () => {
  try { sessionStorage.setItem(SIGNIN_CONFIRM_FLAG, '1'); } catch { /* noop */ }
};
const takeSignInConfirmPending = (): boolean => {
  try {
    if (sessionStorage.getItem(SIGNIN_CONFIRM_FLAG) === '1') {
      sessionStorage.removeItem(SIGNIN_CONFIRM_FLAG);
      return true;
    }
  } catch { /* noop */ }
  return false;
};

// Tracks the last user id that already saw the "logged in" confirmation, so the
// pop fires exactly once per real sign-in even if Supabase emits SIGNED_IN twice
// or a direct store set() races the event callback.
let lastConfirmedUserId: string | null = null;

const isRealUser = (u: User | null | undefined): u is User =>
  !!u && !u.is_anonymous && u.app_metadata?.provider !== 'anonymous';

// Ephemeral-wallet sessions are guest-grade but still an explicit sign-in
// action ("Create Encrypted Ephemeral Key"), so they get the confirmation pop.
const isEphemeralSession = (): boolean => {
  try { return localStorage.getItem('th3vault_is_ephemeral_wallet') === 'true'; }
  catch { return false; }
};

const shortenAddr = (addr: string) =>
  addr.startsWith('0x') && addr.length === 42 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;

/** localStorage: the PIM day index the arcade splash was last dismissed on. */
const ARCADE_SPLASH_DAY_KEY = 'pim_arcade_splash_day';

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  session: null,
  status: 'idle',
  error: null,
  showArcadeSplash: (() => {
    if (typeof window === 'undefined') return false;
    const query = new URLSearchParams(window.location.search);
    if (query.get('skip_splash') === 'true' || query.get('splash') === 'false') return false;
    if (window.location.pathname.startsWith('/play/')) return false;
    if (window.location.pathname.startsWith('/secret/')) return false;
    if (isLaunchPath(window.location.pathname)) return false;
    // "Press start" is a once-a-day screen: the first load of each PIM day gets it.
    try { if (localStorage.getItem(ARCADE_SPLASH_DAY_KEY) === String(getDayIndex())) return false; } catch { /* storage blocked */ }
    return true;
  })(),
  setShowArcadeSplash: (show: boolean) => {
    // Dismissed (pressed start, or skipped by a launch page): don't show it again today.
    if (!show) {
      try { localStorage.setItem(ARCADE_SPLASH_DAY_KEY, String(getDayIndex())); } catch { /* storage blocked */ }
    }
    set({ showArcadeSplash: show });
  },
  showAuthModal: false,
  authModalTab: 'email',
  setAuthModalTab: (tab: AuthModalTab) => {
    set({ authModalTab: tab });
  },
  setShowAuthModal: (show: boolean, tab?: AuthModalTab) => {
    set({ showAuthModal: show, ...(show ? { authModalTab: tab ?? 'email' } : {}) });
  },
  showIdentityModal: false,
  setShowIdentityModal: (show: boolean) => {
    set({ showIdentityModal: show });
  },
  showSignedInConfirm: false,
  signedInAlias: null,
  signedInMethod: null,
  signedInEmail: null,
  setShowSignedInConfirm: (show: boolean) => {
    set({
      showSignedInConfirm: show,
      ...(show ? {} : { signedInAlias: null, signedInMethod: null, signedInEmail: null }),
    });
  },
  confirmSignIn: async (user: User, method?: SignInMethod, aliasOverride?: string) => {
    const meta = (user.user_metadata || {}) as Record<string, any>;
    const wallet = meta.wallet_address || meta.wallet;

    let authMethod: SignInMethod = method || 'email';
    if (!method) {
      if (user.app_metadata?.provider === 'github') authMethod = 'github';
      else if (user.app_metadata?.provider === 'webauthn' || meta.passkey) authMethod = 'passkey';
      else if (wallet && !user.email) authMethod = 'wallet';
      else if (user.email) authMethod = 'email';
    }

    let resolvedAlias = aliasOverride || useVaultStore.getState().displayName;
    if (!resolvedAlias) {
      try {
        const { data: profile } = await supabase
          .from('profiles')
          .select('display_name, username')
          .eq('id', user.id)
          .maybeSingle();
        if (profile) {
          resolvedAlias = profile.display_name || profile.username || null;
        }
      } catch {
        // Non-fatal
      }
    }

    if (!resolvedAlias) {
      resolvedAlias =
        meta.display_name ||
        meta.username ||
        (user.email ? user.email.split('@')[0] : null) ||
        (wallet ? shortenAddr(String(wallet)) : null) ||
        'PILOT';
    }

    console.log('[Auth] Sign-in confirmed for', resolvedAlias, 'method:', authMethod, '— popping confirmation.');
    set({
      showSignedInConfirm: true,
      signedInAlias: String(resolvedAlias),
      signedInMethod: authMethod,
      signedInEmail: user.email || null,
    });
  },
  initialize: async () => {
    if (get().status === 'loading') return;
    set({ status: 'loading' });
    console.log('[Auth] Initializing with Redirect Token check...');

    // Safeguard: Ensure auth initialization never hangs UI for more than 2.5 seconds
    const safetyTimer = setTimeout(() => {
      if (get().status === 'loading' || get().status === 'idle') {
        console.warn('[Auth] Auth initialization timeout fallback reached. Unblocking app.');
        set({ status: 'ready' });
      }
    }, 2500);

    // 1. Inspect URL for redirect tokens or PKCE auth codes (hash fragments preferred, query params as fallback)
    const hashParams = new URLSearchParams(window.location.hash.substring(1));
    const urlParams = new URLSearchParams(window.location.search);
    const accessToken = hashParams.get('access_token') || urlParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token') || urlParams.get('refresh_token');
    const code = urlParams.get('code') || hashParams.get('code');
    let activeSession: Session | null = null;
    let fromRedirect = false;

    // 0. Surface OAuth provider failures (denied consent, misconfigured provider,
    //    redirect-URL mismatch, …) instead of silently falling back to guest.
    //    Supabase bounces these back as ?error=&error_description= with no code.
    const oauthError = urlParams.get('error') || hashParams.get('error');
    if (oauthError) {
      const rawDesc = urlParams.get('error_description') || hashParams.get('error_description') || '';
      const errorCode = urlParams.get('error_code') || hashParams.get('error_code') || '';
      let desc = rawDesc;
      try { desc = decodeURIComponent(rawDesc.replace(/\+/g, ' ')); } catch { /* keep raw */ }
      console.error('[Auth] OAuth redirect error:', oauthError, errorCode, desc);
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('error');
        cleanUrl.searchParams.delete('error_description');
        cleanUrl.searchParams.delete('error_code');
        cleanUrl.hash = '';
        window.history.replaceState({}, document.title, cleanUrl.toString());
      } catch { /* noop */ }

      // identity_already_exists: the OAuth identity belongs to a DIFFERENT PIM
      // account, so the linkIdentity upgrade path can never succeed. Fall back
      // to a direct sign-in into the account that owns the identity (the
      // linkIdentity API call itself returns the authorize URL with no error —
      // the failure only surfaces here at callback time, so the pre-redirect
      // fallback in signInWithProvider never fires). Guarded to a single retry
      // per tab so a repeated failure can't loop.
      if (errorCode === 'identity_already_exists' && !sessionStorage.getItem(OAUTH_RETRY_FLAG)) {
        console.log('[Auth] GitHub identity owned by an existing account — retrying as direct sign-in...');
        try { sessionStorage.setItem(OAUTH_RETRY_FLAG, '1'); } catch { /* noop */ }
        const retryRedirect = (typeof window !== 'undefined' && window.location?.origin) || 'https://pim.th3scr1b3.art';
        try {
          const { data: retryData, error: retryError } = await supabase.auth.signInWithOAuth({
            provider: 'github' as any,
            options: { redirectTo: retryRedirect },
          });
          if (!retryError && retryData?.url) {
            markSignInConfirmPending();
            try {
              transmission.info('ACCOUNT FOUND', 'This GitHub is already linked to a PIM account — signing you into it…', { duration: 6000 });
            } catch { /* noop */ }
            window.location.href = retryData.url;
            return;
          }
          console.error('[Auth] Direct sign-in retry failed:', retryError?.message);
        } catch (retryErr) {
          console.error('[Auth] Direct sign-in retry threw:', retryErr);
        }
        // Retry failed — clear the guard so a fresh manual attempt can try again,
        // and fall through to the surfaced error below.
        try { sessionStorage.removeItem(OAUTH_RETRY_FLAG); } catch { /* noop */ }
      }

      const friendly = `GitHub sign-in failed: ${desc || oauthError}`;
      set({ error: friendly });
      try {
        transmission.error('SIGN-IN FAILED', desc || oauthError, { duration: 9000 });
      } catch { /* toast store not ready — console already captured it */ }
    }

    if (code) {
      console.log('[Auth] Detected OAuth PKCE authorization code. Exchanging for session...');
      try {
        const { data: exchangeData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
        if (exchangeError) throw exchangeError;

        // Clean code from browser history/address bar
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('code');
        window.history.replaceState({}, document.title, cleanUrl.toString());
        try { sessionStorage.removeItem(OAUTH_RETRY_FLAG); } catch { /* noop */ }

        activeSession = exchangeData.session;
        fromRedirect = true;
      } catch (err) {
        console.error('[Auth] Failed to exchange PKCE code for session:', err);
      }
    } else if (accessToken && refreshToken) {
      console.log('[Auth] Detected authorization redirect tokens. Establishing session...');
      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (sessionError) throw sessionError;

        // Clean tokens from browser history/address bar
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('access_token');
        cleanUrl.searchParams.delete('refresh_token');
        cleanUrl.hash = '';
        window.history.replaceState({}, document.title, cleanUrl.toString());

        activeSession = sessionData.session;
        fromRedirect = true;
      } catch (err) {
        console.error('[Auth] Failed to set session from URL redirect tokens:', err);
      }
    }

    // 2. Fetch existing session if we didn't just get one from redirect params
    if (!activeSession) {
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        set({ error: error.message });
      } else {
        activeSession = data.session;
      }
    }

    if (activeSession) {
      const user = activeSession.user;
      if (user && user.email) {
        const userPkey = localStorage.getItem(`th3vault_ephemeral_wallet_pkey_${user.id}`);
        if (userPkey) {
          localStorage.setItem('th3vault_ephemeral_wallet_pkey', userPkey);
        }
      }
      clearTimeout(safetyTimer);
      set({
        session: activeSession,
        user: user ?? null,
        status: 'ready',
      });
      if (user) {
        // Returning from an OAuth / magic-link redirect:
        // pop the "logged in" confirmation exactly once!
        if (fromRedirect && isRealUser(user)) {
          lastConfirmedUserId = user.id;
          void get().confirmSignIn(user);
        } else if (isRealUser(user)) {
          // Returning session, not a fresh sign-in — mark it confirmed so the
          // SIGNED_IN event below can't pop the confirmation on page load.
          lastConfirmedUserId = user.id;
        }
        // Guest → account migration: if a guest session was stashed before this
        // sign-in and we landed on a different, real user, merge the guest's
        // progress in. Chained after ensureProfileAndWallet so the target
        // profile row exists. Also retries any guest card migration parked
        // while the engine update is deploying.
        void get().ensureProfileAndWallet(user).then(() => {
          void maybeMigrateGuestData();
          void maybeMigratePendingGuestCards();
        });
      }
    } else {
      // 3. No session found: perform direct anonymous sign-in for seamless gameplay
      const path = window.location.pathname;
      const isPublicPath = path === '/pitch-deck' || path === '/vault/legal' || isCrawler();
      
      if (!isPublicPath) {
        console.log('[Auth] Attempting direct anonymous sign in...');
        try {
          const { data: anonData, error: anonError } = await supabase.auth.signInAnonymously();
          if (anonError) throw anonError;
          console.log('[Auth] Direct anonymous sign-in successful:', anonData.session?.user?.id);
          set({
            session: anonData.session,
            user: anonData.session?.user ?? null,
            status: 'ready',
          });
          if (anonData.session?.user) {
            lastConfirmedUserId = anonData.session.user.id;
            void get().ensureProfileAndWallet(anonData.session.user);
          }
        } catch (err) {
          console.error('[Auth] Direct anonymous sign-in error:', err);
          set({ status: 'ready' });
        }
      } else {
        // Public pages can continue in idle/ready state without a session
        set({ status: 'ready' });
      }
    }

    if (!subscribed) {
      // Must stay synchronous: supabase-js holds its auth lock while this
      // callback runs, so awaiting any supabase call here deadlocks every
      // later getSession()/invoke(). Follow-up work is deferred below.
      supabase.auth.onAuthStateChange((event, session) => {
        console.log('[Auth] onAuthStateChange:', event, { hasSession: !!session, userId: session?.user?.id?.slice(0, 8) });
        const nextUser = session?.user ?? null;
        set({ session, user: nextUser });
        if (nextUser) linkAnonymousActivity(nextUser.id);
        // Pop the "logged in" confirmation on a real sign-in only — anonymous
        // sessions, token refreshes, and profile updates don't count, and the
        // lastConfirmedUserId guard keeps it to exactly one pop per sign-in.
        // Ephemeral-wallet creation counts: it's an explicit sign-in action.
        if (
          (event === 'SIGNED_IN' || event === 'USER_UPDATED') &&
          nextUser &&
          (isRealUser(nextUser) || isEphemeralSession()) &&
          lastConfirmedUserId !== nextUser.id
        ) {
          lastConfirmedUserId = nextUser.id;
          void get().confirmSignIn(nextUser);
        }
        if (session?.user) {
          const user = session.user;
          if (user.email) {
            const userPkey = localStorage.getItem(`th3vault_ephemeral_wallet_pkey_${user.id}`);
            if (userPkey) {
              localStorage.setItem('th3vault_ephemeral_wallet_pkey', userPkey);
            }
          }
          setTimeout(async () => {
            await get().ensureProfileAndWallet(user);
            useVaultStore.getState().loadVaultData();
            if (isRealUser(user)) {
              // Guest → account migration for in-page sign-ins (email/password,
              // wallet, passkey) that create a fresh user instead of upgrading
              // the anonymous one in place.
              void maybeMigrateGuestData();
            }
            // Retry any guest card migration parked while the engine update deploys.
            void maybeMigratePendingGuestCards();
          }, 0);
        }
      });
      subscribed = true;
    }

    // Initial load if already signed in
    if (activeSession?.user) {
      useVaultStore.getState().loadVaultData();
    }
  },
  signInWithWallet: async () => {
    set({ error: null });
    console.log('[Auth] signInWithWallet started');
    // Wallet sign-in creates a fresh user — stash the guest session first.
    await stashGuestSessionForMigration();

    const fcProvider = await farcasterService.getEthereumProvider();
    let wallet = (fcProvider || (window as any)?.ethereum) as WalletRequest | undefined;

    // If no standard wallet extension is found, fallback to Coinbase Smart Wallet (SDK v4)
    if (!wallet) {
      console.log('[Auth] No window.ethereum found. Initializing Coinbase Smart Wallet SDK v4...');
      try {
        const sdk = new CoinbaseWalletSDK({
          appName: 'Th3vault',
          appLogoUrl: 'https://th3scr1b3.art/icon.png',
        });
        // v4 uses makeWeb3Provider() — getProvider() was removed
        wallet = sdk.makeWeb3Provider() as unknown as WalletRequest;
      } catch (err) {
        console.error('Failed to init Coinbase Smart Wallet SDK:', err);
      }
    }

    if (!wallet) {
      const msg = 'No wallet found. Install MetaMask or open this in a Coinbase Wallet browser.';
      set({ error: msg });
      return { error: msg };
    }

    console.log('[Auth] Wallet provider detected:', typeof wallet);

    // Request accounts FIRST — before any chain checks.
    // Providers like the Coinbase Smart Wallet SDK require the eth_requestAccounts
    // handshake before every other RPC (eth_chainId, wallet_switchEthereumChain, ...).
    // Running chain checks first makes such providers throw opaque internal errors
    // (e.g. "undefined is not an object (evaluating 'n.error')") instead of
    // prompting the user to connect.
    let address: string;
    try {
      console.log('[Auth] Requesting wallet accounts...');
      const accounts = (await wallet.request({ method: 'eth_requestAccounts' })) as string[];
      address = accounts?.[0];
      if (!address) throw new Error('No account returned from wallet.');
    } catch (err: any) {
      const msg = describeWalletError(err);
      console.error('[Auth] eth_requestAccounts failed:', err);
      set({ error: msg });
      return { error: msg };
    }

    // Ensure Base chain (safe now that the provider handshake has completed)
    try {
      const chainId = await wallet.request({ method: 'eth_chainId' });
      console.log('[Auth] Current chain:', chainId);
      const isBase = typeof chainId === 'number'
        ? chainId === 8453
        : typeof chainId === 'string' && (chainId.toLowerCase() === BASE_CHAIN_ID_HEX || chainId === '8453' || chainId.toLowerCase() === 'eip155:8453');

      if (!isBase) {
        console.log('[Auth] Switching to Base...');
        try {
          await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BASE_CHAIN_ID_HEX }] });
        } catch (switchError: any) {
          // Error code 4902 indicates that the chain has not been added to the wallet
          if (switchError.code === 4902) {
            console.log('[Auth] Base chain not added. Adding Base chain...');
            await wallet.request({ method: 'wallet_addEthereumChain', params: [BASE_CHAIN_CONFIG] });
          } else if (farcasterService.isFarcaster()) {
            console.warn('[Auth] Farcaster host bypassed wallet_switchEthereumChain RPC:', switchError);
          } else {
            throw switchError;
          }
        }
        
        // Wait a short duration to let the provider update its internal state
        await new Promise(resolve => setTimeout(resolve, 500));
        
        // Double check chainId (only strictly enforce for external browser extensions, not embedded Farcaster)
        if (!farcasterService.isFarcaster()) {
          const verifyChainId = await wallet.request({ method: 'eth_chainId' });
          const verifiedBase = typeof verifyChainId === 'number'
            ? verifyChainId === 8453
            : typeof verifyChainId === 'string' && (verifyChainId.toLowerCase() === BASE_CHAIN_ID_HEX || verifyChainId === '8453' || verifyChainId.toLowerCase() === 'eip155:8453');
          if (!verifiedBase) {
            throw new Error('Switch your wallet to the Base network to continue.');
          }
        }
      }
    } catch (chainErr: any) {
      if (farcasterService.isFarcaster()) {
        console.warn('[Auth] Farcaster chain verification bypassed for auth:', chainErr);
      } else {
        console.error('[Auth] Chain switch failed:', chainErr);
        const msg = `Network switch failed: ${describeWalletError(chainErr)}`;
        set({ error: msg });
        return { error: msg };
      }
    }

    try {
      console.log('[Auth] Using Universal Smart Wallet EIP-1271 Auth Flow...');

      // 1. Address (obtained above via eth_requestAccounts)

      // 2. Request server-generated nonce for replay protection (C2 audit fix)
      const { data: nonce, error: nonceErr } = await supabase.rpc('generate_auth_nonce', {
        p_wallet_address: address,
      });
      if (nonceErr || !nonce) throw new Error('Failed to generate auth nonce: ' + (nonceErr?.message || 'empty response'));

      // 3. Prepare Message with nonce and timestamp
      const timestamp = new Date().toISOString();
      const message = `Sign in to PIM : th3v4ult\nNonce: ${nonce}\nTimestamp: ${timestamp}`;
      const hexMsg = '0x' + Array.from(new TextEncoder().encode(message))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');

      // 4. Sign Message
      const signature = await wallet.request({
        method: 'personal_sign',
        params: [hexMsg, address],
      });

      // 5. Verify via Edge Function (pass nonce for server-side validation)
      const { data, error } = await invokeAuthSmartWallet({ address, message, signature, nonce });

      if (error || !data?.success) {
        throw new Error(data?.error || (await describeEdgeFunctionError(error)) || 'Verification failed');
      }

      // 5. Establish Session
      const { error: sessionError } = await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });

      if (sessionError) throw sessionError;

      // Clear ephemeral flag since user explicitly connected an external Web3 wallet
      localStorage.removeItem('th3vault_is_ephemeral_wallet');

      set({ session: data.session, user: data.user, showAuthModal: false });
      lastConfirmedUserId = data.user.id;
      void get().confirmSignIn(data.user, 'wallet');

      // Log EVM Wallet connect event
      logAnalyticsEvent('wallet_connect', { address });

      // Trigger data load
      try {
        await useVaultStore.getState().loadVaultData();
        console.log('[Auth] loadVaultData completed');
      } catch (loadErr) {
        console.warn('[Auth] loadVaultData failed (non-fatal):', loadErr);
      }

      return { error: null };

    } catch (thrown) {
      const msg = thrown instanceof Error ? thrown.message : String(thrown);
      console.error('[Auth] signInWithWallet THREW:', thrown);
      set({ error: `Wallet sign-in failed: ${msg}` });
      return { error: msg };
    }
  },
  signInWithEphemeralWallet: async () => {
    console.log('[Auth] Starting Ephemeral Wallet fallback...');
    // Key sign-in lands on the wallet's own user — stash the guest session first.
    await stashGuestSessionForMigration();
    try {
      let pkey = localStorage.getItem('th3vault_ephemeral_wallet_pkey');
      if (!pkey) {
        const wallet = Wallet.createRandom();
        pkey = wallet.privateKey;
        localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);
        console.log('[Auth] Generated new ephemeral wallet address:', wallet.address);
      }
      
      const wallet = new Wallet(pkey);
      const address = wallet.address;

      // Request server-generated nonce for replay protection (C2 audit fix)
      const { data: nonce, error: nonceErr } = await supabase.rpc('generate_auth_nonce', {
        p_wallet_address: address,
      });
      if (nonceErr || !nonce) throw new Error('Failed to generate auth nonce: ' + (nonceErr?.message || 'empty response'));

      const timestamp = new Date().toISOString();
      const message = `Sign in to PIM : th3v4ult\nNonce: ${nonce}\nTimestamp: ${timestamp}`;
      
      console.log('[Auth] Signing with Ephemeral Wallet:', address);
      const signature = await wallet.signMessage(message);
      
      const { data, error } = await invokeAuthSmartWallet({ address, message, signature, nonce });
      
      if (error || !data?.success) {
        throw new Error(data?.error || (await describeEdgeFunctionError(error)) || 'Verification failed');
      }
      
      const { error: sessionError } = await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
      
      if (sessionError) throw sessionError;

      // Mark session explicitly as ephemeral and persist user key BEFORE the
      // SIGNED_IN event fires, so the sign-in confirmation pop sees the flag.
      if (data.user?.id) {
        localStorage.setItem('th3vault_is_ephemeral_wallet', 'true');
        localStorage.setItem(`th3vault_ephemeral_wallet_pkey_${data.user.id}`, pkey);
        localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);
      }

      set({ session: data.session, user: data.user, status: 'ready', showAuthModal: false });
      lastConfirmedUserId = data.user.id;
      void get().confirmSignIn(data.user, 'wallet');

      // Log Ephemeral Wallet create event
      logAnalyticsEvent('ephemeral_wallet_create', { address });
      
      try {
        await useVaultStore.getState().loadVaultData();
      } catch (loadErr) {
        console.warn('[Auth] loadVaultData failed:', loadErr);
      }

      return { error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Auth] Ephemeral Wallet authentication failed:', err);
      set({ error: `Authentication failed: ${msg}`, status: 'ready' });
      return { error: msg };
    }
  },
  signInWithPrivateKey: async (rawPrivateKey: string) => {
    let pkey = rawPrivateKey.trim();
    if (!pkey) {
      return { error: 'Enter your private key.' };
    }
    if (!pkey.startsWith('0x')) {
      pkey = '0x' + pkey;
    }

    let wallet: Wallet;
    try {
      wallet = new Wallet(pkey);
    } catch {
      return { error: 'Invalid private key format. Must be a 32-byte hex string (64 or 66 characters).' };
    }

    const address = wallet.address;
    set({ status: 'loading', error: null });
    // Key sign-in lands on the wallet's own user — stash the guest session first.
    await stashGuestSessionForMigration();

    try {
      // Request server-generated nonce for replay protection (C2 audit fix)
      const { data: nonce, error: nonceErr } = await supabase.rpc('generate_auth_nonce', {
        p_wallet_address: address,
      });
      if (nonceErr || !nonce) {
        throw new Error('Failed to generate auth nonce: ' + (nonceErr?.message || 'empty response'));
      }

      const timestamp = new Date().toISOString();
      const message = `Sign in to PIM : th3v4ult\nNonce: ${nonce}\nTimestamp: ${timestamp}`;

      console.log('[Auth] Signing with imported private key:', address);
      const signature = await wallet.signMessage(message);

      const { data, error } = await invokeAuthSmartWallet({ address, message, signature, nonce });

      if (error || !data?.success) {
        throw new Error(data?.error || (await describeEdgeFunctionError(error)) || 'Verification failed');
      }

      const { error: sessionError } = await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });

      if (sessionError) throw sessionError;

      // Mark session explicitly as ephemeral with this imported key
      if (data.user?.id) {
        localStorage.setItem('th3vault_is_ephemeral_wallet', 'true');
        localStorage.setItem(`th3vault_ephemeral_wallet_pkey_${data.user.id}`, pkey);
        localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);
      }

      set({ session: data.session, user: data.user, status: 'ready', showAuthModal: false });
      lastConfirmedUserId = data.user.id;
      void get().confirmSignIn(data.user, 'wallet');

      // Log Ephemeral Wallet import event
      logAnalyticsEvent('wallet_import_key', { address });

      try {
        await useVaultStore.getState().loadVaultData(true);
      } catch (loadErr) {
        console.warn('[Auth] loadVaultData failed:', loadErr);
      }

      return { error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Auth] Private key authentication failed:', err);
      set({ error: `Authentication failed: ${msg}`, status: 'ready' });
      return { error: msg };
    }
  },
  signUpWithEmail: async (email, password) => {
    set({ error: null, status: 'loading' });
    // Email sign-up creates a fresh user — stash the guest session first.
    await stashGuestSessionForMigration();
    try {
      const wallet = Wallet.createRandom();
      const address = wallet.address;
      const pkey = wallet.privateKey;

      const redirectUrl = getAuthRedirectUrl();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: redirectUrl,
          data: {
            wallet_address: address,
          },
        },
      });

      if (error) throw error;
      if (!data.user) throw new Error('Sign up failed: no user data returned.');

      const userId = data.user.id;
      localStorage.setItem(`th3vault_ephemeral_wallet_pkey_${userId}`, pkey);
      localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);

      // Only upsert profile if session is established. (Trigger handle_new_user automatically creates
      // the profile row anyway, so this is redundant and would fail due to RLS if session is null)
      if (data.session) {
        const { error: profileErr } = await supabase
          .from('profiles')
          .upsert({ id: userId, wallet_address: address });

        if (profileErr) {
          console.warn('[Auth] Profiles upsert error:', profileErr.message);
        }
      }

      set({ 
        session: data.session, 
        user: data.user, 
        status: 'ready', 
        showAuthModal: !data.session 
      });

      try {
        if (data.session) {
          await useVaultStore.getState().loadVaultData();
        }
      } catch (loadErr) {
        console.warn('[Auth] loadVaultData failed:', loadErr);
      }

      if (!data.session) {
        return { error: null, confirmationRequired: true };
      }

      if (data.user) {
        lastConfirmedUserId = data.user.id;
        void get().confirmSignIn(data.user, 'email');
      }

      return { error: null };
    } catch (err: any) {
      console.error('[Auth] signUpWithEmail error:', err);
      const rawMsg = err?.message || String(err);
      let friendlyMsg = rawMsg;
      if (rawMsg.toLowerCase().includes('rate limit') || rawMsg.toLowerCase().includes('over_email_send_rate_limit')) {
        friendlyMsg = 'Email hourly send limit reached. Connect via Web3 (instant) or GitHub for immediate access.';
      }
      set({ error: friendlyMsg, status: 'ready' });
      return { error: friendlyMsg };
    }
  },
  signInWithEmail: async (email, password) => {
    set({ error: null, status: 'loading' });
    // Password sign-in creates a fresh session — stash the guest session first.
    await stashGuestSessionForMigration();
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;
      if (!data.user) throw new Error('Sign in failed: no user returned.');

      const userId = data.user.id;
      const { data: profile } = await supabase
        .from('profiles')
        .select('wallet_address')
        .eq('id', userId)
        .maybeSingle();

      let linkedAddress = profile?.wallet_address;
      let pkey = localStorage.getItem(`th3vault_ephemeral_wallet_pkey_${userId}`);

      if (!linkedAddress) {
        const wallet = Wallet.createRandom();
        linkedAddress = wallet.address;
        pkey = wallet.privateKey;

        localStorage.setItem(`th3vault_ephemeral_wallet_pkey_${userId}`, pkey);
        localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);

        await supabase
          .from('profiles')
          .upsert({ id: userId, wallet_address: linkedAddress });

        await supabase.auth.updateUser({
          data: { wallet_address: linkedAddress }
        });
      } else {
        if (pkey) {
          localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);
        } else {
          // SECURITY: Existing wallet detected but local private key is missing (new device).
          // Do NOT overwrite the wallet_address — this would orphan any on-chain assets.
          // Keep the DB wallet address and warn the user to import their key.
          console.warn('[Auth] New device detected. Existing wallet preserved:', linkedAddress, '— user must import their private key to sign transactions on this device.');
          // Still set linkedAddress from DB so the app can display it
        }
      }

      set({ session: data.session, user: data.user, status: 'ready', showAuthModal: false });
      lastConfirmedUserId = data.user.id;
      void get().confirmSignIn(data.user, 'email');

      try {
        await useVaultStore.getState().loadVaultData();
      } catch (loadErr) {
        console.warn('[Auth] loadVaultData failed:', loadErr);
      }

      return { error: null };
    } catch (err: any) {
      console.error('[Auth] signInWithEmail error:', err);
      set({ error: err.message, status: 'ready' });
      return { error: err.message };
    }
  },
  signOut: async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn('[Auth] signOut error:', err);
    }
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch (err) {
      console.warn('[Auth] clear storage error:', err);
    }
    lastConfirmedUserId = null;
    try {
      useVaultStore.getState().resetToBlankSlate?.();
    } catch (err) {
      console.warn('[Auth] reset error:', err);
    }
    set({
      user: null,
      session: null,
      error: null,
      showAuthModal: false,
      showSignedInConfirm: false,
      signedInAlias: null,
      signedInMethod: null,
      signedInEmail: null,
      showArcadeSplash: true,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pim_signout_reset'));
    }
  },
  signInWithProvider: async (provider) => {
    set({ error: null, status: 'loading' });
    const currentUser = get().user;
    const isAnon = currentUser?.is_anonymous || currentUser?.app_metadata?.provider === 'anonymous';
    // If the provider is already linked elsewhere (identity_already_exists), the
    // fallback OAuth sign-in creates a fresh user — stash the guest first.
    await stashGuestSessionForMigration();

    const redirectUrl = getAuthRedirectUrl();

    try {
      if (isAnon) {
        // Upgrade anonymous user by linking OAuth identity (preserves user ID + all data)
        const { data, error } = await supabase.auth.linkIdentity({
          provider: provider as any,
          options: {
            redirectTo: redirectUrl,
          },
        });
        if (error) {
          const msg = error.message.toLowerCase();
          // If social account is already linked to an existing account, fallback to standard OAuth login
          if (msg.includes('already') || msg.includes('linked') || msg.includes('exists')) {
            console.log('[Auth] Provider account already registered. Falling back to OAuth sign-in...');
            const { data: oauthData, error: oauthError } = await supabase.auth.signInWithOAuth({
              provider: provider as any,
              options: {
                redirectTo: redirectUrl,
              },
            });
            if (oauthError) {
              set({ error: oauthError.message, status: 'ready' });
              return { error: oauthError.message };
            }
            if (oauthData?.url) {
              markSignInConfirmPending();
              window.location.href = oauthData.url;
              return { error: null };
            }
            return { error: null };
          }
          set({ error: error.message, status: 'ready' });
          return { error: error.message };
        }
        if (data?.url) {
          markSignInConfirmPending();
          window.location.href = data.url;
          return { error: null };
        }
      } else {
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: provider as any,
          options: {
            redirectTo: redirectUrl,
          },
        });
        if (error) {
          set({ error: error.message, status: 'ready' });
          return { error: error.message };
        }
        if (data?.url) {
          markSignInConfirmPending();
          window.location.href = data.url;
          return { error: null };
        }
      }

      return { error: null };
    } catch (thrown: any) {
      const msg = thrown?.message || String(thrown);
      set({ error: msg, status: 'ready' });
      return { error: msg };
    }
  },
  signInWithMagicLink: async (email) => {
    set({ error: null, status: 'loading' });
    const currentUser = get().user;
    const isAnon = currentUser?.is_anonymous || currentUser?.app_metadata?.provider === 'anonymous';
    // OTP sign-in to an existing email creates a fresh user — stash the guest first.
    await stashGuestSessionForMigration();
    const redirectUrl = getAuthRedirectUrl();

    try {
      if (isAnon) {
        // Upgrade anonymous user by adding email (preserves user ID + all data)
        const { error } = await supabase.auth.updateUser(
          { email },
          { emailRedirectTo: redirectUrl }
        );
        if (error) {
          const msg = error.message.toLowerCase();
          if (msg.includes('rate limit') || msg.includes('over_email_send_rate_limit')) {
            const friendly = EMAIL_LIMIT_MESSAGE;
            set({ error: friendly, status: 'ready' });
            return { error: friendly };
          }
          // If email already belongs to an existing account, fallback to Magic Link OTP sign-in
          if (msg.includes('already') || msg.includes('registered') || msg.includes('exists') || (error as any)?.code === 'email_exists') {
            console.log('[Auth] Email already registered to existing account. Falling back to OTP sign-in...');
            const { error: otpError } = await supabase.auth.signInWithOtp({
              email,
              options: {
                emailRedirectTo: redirectUrl,
              },
            });
            if (otpError) {
              const otpMsg = otpError.message.toLowerCase();
              const friendly = otpMsg.includes('rate limit') || otpMsg.includes('over_email_send_rate_limit')
                ? EMAIL_LIMIT_MESSAGE
                : otpError.message;
              set({ error: friendly, status: 'ready' });
              return { error: friendly };
            }
            lastCodeSent = { email: email.trim(), kind: 'email' };
            set({ status: 'ready' });
            markSignInConfirmPending();
            return { error: null };
          }
          set({ error: error.message, status: 'ready' });
          return { error: error.message };
        }
      } else {
        const { error } = await supabase.auth.signInWithOtp({
          email,
          options: {
            emailRedirectTo: redirectUrl,
          },
        });
        if (error) {
          const msg = error.message.toLowerCase();
          const friendly = msg.includes('rate limit') || msg.includes('over_email_send_rate_limit')
            ? EMAIL_LIMIT_MESSAGE
            : error.message;
          set({ error: friendly, status: 'ready' });
          return { error: friendly };
        }
      }

      lastCodeSent = { email: email.trim(), kind: isAnon ? 'email_change' : 'email' };
      set({ status: 'ready' });
      markSignInConfirmPending();
      return { error: null };
    } catch (thrown: any) {
      const msg = thrown?.message || String(thrown);
      let friendly = msg;
      if (msg.toLowerCase().includes('rate limit') || msg.toLowerCase().includes('over_email_send_rate_limit')) {
        friendly = EMAIL_LIMIT_MESSAGE;
      }
      set({ error: friendly, status: 'ready' });
      return { error: friendly };
    }
  },
  verifyEmailOtp: async (email: string, token: string) => {
    set({ error: null, status: 'loading' });
    // OTP verification may land on a different user than the guest — stash first.
    await stashGuestSessionForMigration();
    try {
      console.log('[Auth] Verifying email OTP code...');
      const kind: CodeKind = lastCodeSent?.email === email.trim()
        ? lastCodeSent.kind
        : get().user?.is_anonymous ? 'email_change' : 'email';
      const { data, error } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: token.trim(),
        type: kind,
      });

      if (error) throw error;
      if (!data.user || !data.session) throw new Error('Verification failed: no session returned.');

      const userId = data.user.id;
      const { data: profile } = await supabase
        .from('profiles')
        .select('wallet_address')
        .eq('id', userId)
        .maybeSingle();

      let linkedAddress = profile?.wallet_address;
      let pkey = localStorage.getItem(`th3vault_ephemeral_wallet_pkey_${userId}`);

      if (!linkedAddress) {
        const wallet = Wallet.createRandom();
        linkedAddress = wallet.address;
        pkey = wallet.privateKey;

        localStorage.setItem(`th3vault_ephemeral_wallet_pkey_${userId}`, pkey);
        localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);

        await supabase
          .from('profiles')
          .upsert({ id: userId, wallet_address: linkedAddress });

        await supabase.auth.updateUser({
          data: { wallet_address: linkedAddress }
        });
      } else if (pkey) {
        localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);
      }

      set({ session: data.session, user: data.user, status: 'ready', showAuthModal: false });
      lastConfirmedUserId = userId;
      void get().confirmSignIn(data.user, 'email');

      await get().ensureProfileAndWallet(data.user);
      try {
        await useVaultStore.getState().loadVaultData();
      } catch (loadErr) {
        console.warn('[Auth] loadVaultData failed:', loadErr);
      }

      return { error: null };
    } catch (err: any) {
      console.error('[Auth] verifyEmailOtp error:', err);
      const rawMsg = err?.message || String(err);
      let friendly = rawMsg;
      // Supabase gives the same answer for a wrong code and an expired one.
      if (/expired|invalid/i.test(rawMsg)) {
        friendly = 'That code didn\'t work. Check it, or send a new one.';
      }
      set({ error: friendly, status: 'ready' });
      return { error: friendly };
    }
  },
  isPasskeySupported: () => {
    return (
      typeof window !== 'undefined' &&
      typeof window.PublicKeyCredential !== 'undefined' &&
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
    );
  },
  signInWithPasskey: async () => {
    set({ error: null, status: 'loading' });
    // Passkey sign-in may land on an existing account — stash the guest first.
    await stashGuestSessionForMigration();
    try {
      console.log('[Auth] Initiating WebAuthn Passkey sign-in...');
      const { data, error } = await supabase.auth.signInWithPasskey();
      if (error) throw error;
      if (!data?.session || !data?.user) {
        throw new Error('Passkey verification failed: no session returned.');
      }

      set({
        session: data.session,
        user: data.user,
        status: 'ready',
        showAuthModal: false,
      });

      logAnalyticsEvent('passkey_login_success', { userId: data.user.id });
      lastConfirmedUserId = data.user.id;
      void get().confirmSignIn(data.user, 'passkey');

      await get().ensureProfileAndWallet(data.user);
      try {
        await useVaultStore.getState().loadVaultData();
      } catch (loadErr) {
        console.warn('[Auth] loadVaultData failed:', loadErr);
      }

      return { error: null };
    } catch (err: any) {
      console.error('[Auth] signInWithPasskey error:', err);
      const msg = err?.name === 'NotAllowedError' || err?.message?.includes('NotAllowedError') || err?.message?.includes('cancelled')
        ? 'Passkey sign-in was cancelled or timed out.'
        : err?.message || 'Passkey sign-in failed.';
      set({ error: msg, status: 'ready' });
      return { error: msg };
    }
  },
  registerPasskey: async (email?: string) => {
    set({ error: null });
    try {
      console.log('[Auth] Initiating WebAuthn Passkey registration...');
      let currentUser = get().user;
      const isAnon = !currentUser || currentUser.is_anonymous || currentUser.app_metadata?.provider === 'anonymous';

      if (isAnon) {
        if (email && email.trim().includes('@')) {
          // Upgrade anonymous user by adding email identity first
          const { data: updateData, error: updateErr } = await supabase.auth.updateUser(
            { email: email.trim() },
            { emailRedirectTo: getAuthRedirectUrl() }
          );
          if (updateErr) {
            const msg = updateErr.message.toLowerCase();
            if (msg.includes('rate limit') || msg.includes('over_email_send_rate_limit')) {
              throw new Error(EMAIL_LIMIT_MESSAGE);
            }
            if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
              throw new Error('That email already has an account. Sign in with a code or your passkey.');
            }
            throw updateErr;
          }
          if (updateData?.user) {
            currentUser = updateData.user;
            set({ user: currentUser });
          }
        } else {
          const msg = 'Enter a valid email to set up your passkey.';
          set({ error: msg });
          return { error: msg };
        }
      }

      const { data, error } = await supabase.auth.registerPasskey();
      if (error) {
        if (error.message.toLowerCase().includes('anonymous')) {
          const msg = 'Enter a valid email to set up your passkey.';
          set({ error: msg });
          return { error: msg };
        }
        throw error;
      }

      logAnalyticsEvent('passkey_registered', { userId: get().user?.id });
      return { error: null, data };
    } catch (err: any) {
      console.error('[Auth] registerPasskey error:', err);
      let msg = err?.message || 'Passkey registration failed.';
      if (err?.name === 'NotAllowedError' || msg.includes('NotAllowedError') || msg.includes('cancelled') || msg.includes('dismissed')) {
        msg = 'Passkey setup was cancelled.';
      } else if (msg.toLowerCase().includes('anonymous')) {
        msg = 'Enter a valid email to set up your passkey.';
      }
      set({ error: msg });
      return { error: msg };
    }
  },
  ensureProfileAndWallet: async (user: User) => {
    const userId = user.id;
    // 1. Fetch profile
    const { data: profile } = await supabase
      .from('profiles')
      .select('wallet_address, username, display_name, avatar_url')
      .eq('id', userId)
      .maybeSingle();

    // 1b. Sync Farcaster profile identity if running inside Farcaster Mini App
    const fcUser = farcasterService.getUser();
    if (fcUser && fcUser.username) {
      const updates: Record<string, string> = {};
      const currentUsername = profile?.username;
      if (!currentUsername || currentUsername.startsWith('user_') || currentUsername.startsWith('anon_')) {
        updates.username = fcUser.username;
      }
      if (fcUser.displayName && !profile?.display_name) {
        updates.display_name = fcUser.displayName;
      }
      if (fcUser.pfpUrl && !profile?.avatar_url) {
        updates.avatar_url = fcUser.pfpUrl;
      }
      if (Object.keys(updates).length > 0) {
        await supabase.from('profiles').update(updates).eq('id', userId);
        console.log('[Auth] Farcaster profile identity synced:', updates);
      }
    }

    let linkedAddress = profile?.wallet_address;
    let pkey = localStorage.getItem(`th3vault_ephemeral_wallet_pkey_${userId}`);
    const globalPkey = localStorage.getItem('th3vault_ephemeral_wallet_pkey');

    // Check if this session is an internal ephemeral wallet (either explicit flag or existing private key)
    const isEphemeralSession = localStorage.getItem('th3vault_is_ephemeral_wallet') === 'true' ||
      !!pkey ||
      !!globalPkey;

    // If it's a real external Web3 wallet login (MetaMask / Coinbase Smart Wallet with NO local private key)
    const isExternalWallet = !isEphemeralSession && (
      user.user_metadata?.is_smart_wallet || 
      !user.email || 
      SMART_WALLET_EMAIL_DOMAINS.some((domain) => user.email!.endsWith(domain))
    );

    if (isExternalWallet) {
      localStorage.removeItem('th3vault_ephemeral_wallet_pkey');
      return;
    }

    // Restore or sync ephemeral key across keys
    if (pkey && !globalPkey) {
      localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);
    } else if (!pkey && globalPkey) {
      pkey = globalPkey;
      localStorage.setItem(`th3vault_ephemeral_wallet_pkey_${userId}`, pkey);
    }

    if (!linkedAddress) {
      // Generate or reuse existing ephemeral wallet
      const wallet = pkey ? new Wallet(pkey) : Wallet.createRandom();
      linkedAddress = wallet.address;
      pkey = wallet.privateKey;

      localStorage.setItem(`th3vault_ephemeral_wallet_pkey_${userId}`, pkey);
      localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);

      await supabase
        .from('profiles')
        .upsert({ id: userId, wallet_address: linkedAddress });

      // Saving fires USER_UPDATED, which runs this again: skip it once the address is there,
      // or a profile that can't be saved would loop forever.
      if (user.user_metadata?.wallet_address !== linkedAddress) {
        await supabase.auth.updateUser({
          data: { wallet_address: linkedAddress }
        });
      }
      console.log('[Auth] Ephemeral wallet bound to profile:', linkedAddress);
    } else {
      if (pkey) {
        localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);
      } else {
        // SECURITY: New device detected — existing on-chain wallet address preserved.
        // Do NOT overwrite wallet_address in DB, as user may have NFTs minted to it.
        // Generate a new local ephemeral key for gasless client-side signing only.
        // The DB wallet_address remains unchanged so on-chain assets stay linked.
        const wallet = Wallet.createRandom();
        pkey = wallet.privateKey;

        localStorage.setItem(`th3vault_ephemeral_wallet_pkey_${userId}`, pkey);
        localStorage.setItem('th3vault_ephemeral_wallet_pkey', pkey);

        console.warn('[Auth] New device detected. Existing wallet preserved:', linkedAddress, '— local ephemeral key generated for gasless signing only.');
      }
    }
  },
}));
