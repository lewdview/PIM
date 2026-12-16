import { createClient } from '@supabase/supabase-js';
import { sharedAuthStorage } from './sharedAuthStorage';

const configuredUrl = (
  import.meta.env.VITE_SUPABASE_URL || 
  import.meta.env.SUPABASE_URL || 
  import.meta.env.NEXT_PUBLIC_SUPABASE_URL || 
  ""
).trim();

const configuredKey = (
  import.meta.env.VITE_SUPABASE_ANON_KEY || 
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 
  import.meta.env.SUPABASE_ANON_KEY || 
  import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 
  import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 
  ""
).trim();

// Vercel previews can be built without real Supabase settings (.env.production only
// holds placeholders), and createClient throws on those before any page renders. On a
// preview host, start with an address that never answers instead: the app then uses its
// bundled catalog. Everywhere else bad settings still fail loudly.
const isConfigured = /^https?:\/\//i.test(configuredUrl) && configuredKey !== '';
const isPreviewHost = typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');
const runOffline = !isConfigured && isPreviewHost;

export const SUPABASE_URL = runOffline ? 'https://offline.invalid' : configuredUrl;
export const SUPABASE_ANON_KEY = runOffline ? 'offline' : configuredKey;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error(
    'Missing Supabase environment variables. ' +
    'Copy .env.example to .env.local and fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
  );
}

// Dynamically determine cookie options for cross-subdomain sharing
const getAuthOptions = () => {
  if (typeof window === 'undefined') return {};

  return {
    persistSession: true,
    autoRefreshToken: true,
    // The app exchanges the OAuth PKCE code itself in useAuthStore.initialize()
    // (with URL cleanup + error surfacing). Leaving the client's auto-detect on
    // would race the manual exchange for the same ?code= and one side would
    // always fail, so it stays off — single deterministic callback path.
    detectSessionInUrl: false,
    storageKey: 'th3scr1b3-auth-token',
    // One session across every *.th3scr1b3.art site (see sharedAuthStorage.ts).
    storage: sharedAuthStorage(),
    experimental: {
      passkey: true,
    },
  };
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: getAuthOptions(),
  // Offline preview: answer at once, or every request sits through its retries first.
  ...(runOffline && { global: { fetch: async () => Response.json({ message: 'Supabase is not configured on this preview' }, { status: 404 }) } }),
});

const rawStorageBase = (
  import.meta.env.VITE_STORAGE_BASE_URL ||
  import.meta.env.VITE_R2_URL ||
  import.meta.env.VITE_WASABI_URL ||
  import.meta.env.VITE_MEDIA_BASE_URL ||
  import.meta.env.STORAGE_BASE_URL ||
  'https://files.th3scr1b3.art/'
).replace(/\/?$/, '/');

export const STORAGE_BASE = rawStorageBase.replace(/^(https?:\/\/)(?!files\.)th3scr1b3\.art\//i, '$1files.th3scr1b3.art/');
