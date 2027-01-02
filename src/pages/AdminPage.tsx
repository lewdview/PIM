import { useState, useCallback, useMemo, useEffect } from 'react';
import {
  getAdminConfig,
  initAdminConfig,
  saveAdminConfig,
  resetAdminConfig,
  exportAdminConfig,
  importAdminConfig,
  simulatePulls,
  getConfigHistory,
  type AdminConfig,
  } from '../utils/adminConfig';
import type { Rarity } from '../utils/rarity';
import { ROLL_RATES } from '../utils/rarity';
import { getEchoPoolStats, flushEchoPool, fetchLiveEchoPool, type EchoCard } from '../utils/echoSystem';
import '../styles/AdminStyles.css';
import { supabase } from '../services/supabaseClient';
import { parseSongId } from '../lib/songId';
import { fetchAllCards, createStripeCheckoutSession, redirectToStripeCheckout, type VaultCard } from '../services/vaultService';
import { Users, BarChart3, RefreshCw, Filter, Calendar, Zap, Flame, Trash2, AlertTriangle, Megaphone, Radio, Send, Bell, Eye, EyeOff, CreditCard, DollarSign, ExternalLink } from 'lucide-react';
import type { AnnouncementCategory, AnnouncementPriority, SystemAnnouncement } from '../store/useNotificationStore';
import Gen1Dashboard from '../components/admin/Gen1Dashboard';
import AdminDropAnimationsSection from '../components/admin/AdminDropAnimationsSection';

// ===== RARITY DISPLAY HELPERS =====
const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'legendary', 'mythic'];
const RARITY_COLORS: Record<Rarity, string> = {
  common: '#7a8090',
  uncommon: '#00d4aa',
  rare: '#4d8fff',
  legendary: '#c44dff',
  mythic: '#ffd700',
};

// Shop packs print their odds and score rewards use the Foil Pack's, so these are the rest: daily, campaign and targeted pulls.
const PACK_KEYS = ['free', 'taste', 'light', 'dark', 'targeted_pull'].filter((k) => ROLL_RATES[k]);
const PACK_LABELS: Record<string, string> = {
  free: 'FREE', taste: 'TASTE', light: 'LIGHT', dark: 'DARK',
  month: 'MONTH', miss_out: 'MISS OUT', special_picks: 'SPECIAL',
  prophecy: 'PROPHECY', alpha: 'ALPHA',
};

// ===== ADMIN GATE =====
const ADMIN_PASSPHRASE_HASH = 'd58f380b169d36c2fe217dadc3caa620193197132b55ba52b0947882b78c4983';
const ADMIN_AUTH_KEY = 'th3vault_admin_auth';

function AdminGate({ onAuthenticate }: { onAuthenticate: () => void }) {
  const [input, setInput] = useState('');
  const [error, setError] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Fallback/safety check if crypto is unavailable (e.g. non-HTTPS context without localhost)
    if (!window.crypto || !window.crypto.subtle) {
      console.error('Web Crypto API not available. Cannot authenticate.');
      setError(true);
      setTimeout(() => setError(false), 800);
      return;
    }

    try {
      const msgBuffer = new TextEncoder().encode(input.toLowerCase());
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', msgBuffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

      if (hashHex === ADMIN_PASSPHRASE_HASH) {
        sessionStorage.setItem(ADMIN_AUTH_KEY, 'true');
        // Store plaintext in a different key for background APIs if needed, as per memory guidelines
        sessionStorage.setItem('th3vault_admin_pass', input.toLowerCase());
        onAuthenticate();
      } else {
        setError(true);
        setTimeout(() => setError(false), 800);
      }
    } catch (err) {
      console.error('Hashing error:', err);
      setError(true);
      setTimeout(() => setError(false), 800);
    }
  };

  return (
    <div className="admin-gate">
      <div style={{ textAlign: 'center' }}>
        <div style={{
          fontFamily: '"Impact", "Arial Black", sans-serif',
          fontSize: '48px',
          textTransform: 'uppercase',
          letterSpacing: '-0.02em',
          color: '#ff3800',
          textShadow: '0 0 20px rgba(255, 56, 0, 0.3)',
        }}>
          ADMIN
        </div>
        <div style={{
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '10px',
          textTransform: 'uppercase',
          letterSpacing: '0.3em',
          opacity: 0.4,
          marginTop: '4px',
        }}>
          th3v4ult control panel
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="admin-gate-box" style={{
          transition: 'transform 0.1s',
          transform: error ? 'translateX(8px)' : 'none',
          animation: error ? 'shake 0.3s ease-in-out' : 'none',
        }}>
          <label style={{
            display: 'block',
            fontFamily: '"JetBrains Mono", monospace',
            fontSize: '9px',
            textTransform: 'uppercase',
            letterSpacing: '0.15em',
            opacity: 0.5,
            marginBottom: '8px',
          }}>
            Passphrase
          </label>
          <input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Enter admin passphrase"
            autoFocus
          />
          <button aria-label="Action button" type="submit">Access Dashboard</button>
          {error && (
            <div style={{
              marginTop: '12px',
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '10px',
              color: '#ff3800',
              textAlign: 'center',
            }}>
              INVALID PASSPHRASE
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

// ===== RATE BAR VISUALIZATION =====
function RateBar({ rates }: { rates: number[] }) {
  return (
    <div className="rate-bar-container">
      {RARITIES.map((r, i) => {
        const val = rates[i] || 0;
        if (val <= 0) return null;
        return (
          <div
            key={r}
            className="rate-bar-segment"
            style={{
              width: `${val}%`,
              background: RARITY_COLORS[r],
            }}
            title={`${r}: ${val}%`}
          >
            {val >= 5 && <span>{val.toFixed(val % 1 === 0 ? 0 : 1)}%</span>}
          </div>
        );
      })}
    </div>
  );
}

// ===== SIMULATION CHART =====
function SimulationChart({ results, total }: { results: Record<Rarity, number>; total: number }) {
  const maxCount = Math.max(...RARITIES.map(r => results[r] || 0), 1);

  return (
    <div className="sim-chart">
      {RARITIES.map(r => {
        const count = results[r] || 0;
        const pct = ((count / total) * 100).toFixed(1);
        const height = (count / maxCount) * 100;

        return (
          <div key={r} className="sim-bar">
            <div className="sim-bar-value" style={{ color: RARITY_COLORS[r] }}>
              {pct}%
            </div>
            <div
              className="sim-bar-fill"
              style={{
                height: `${height}%`,
                background: RARITY_COLORS[r],
                boxShadow: `0 0 8px ${RARITY_COLORS[r]}44`,
              }}
            />
            <div className="sim-bar-label" style={{ color: RARITY_COLORS[r] }}>
              {r.slice(0, 3)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ===== TOGGLE SWITCH =====
function Toggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      className={`admin-toggle ${on ? 'on' : ''}`}
      onClick={onToggle}
      type="button"
    >
      <div className="admin-toggle-knob" />
    </button>
  );
}

// ===== MAIN ADMIN PAGE =====
export default function AdminPage() {
  const [authenticated, setAuthenticated] = useState(() =>
    sessionStorage.getItem(ADMIN_AUTH_KEY) === 'true'
  );
  const [config, setConfig] = useState<AdminConfig>(() => getAdminConfig());
  const [activePackTab, setActivePackTab] = useState(PACK_KEYS[0]);
  const [simResults, setSimResults] = useState<Record<Rarity, number> | null>(null);
  const [simCount, setSimCount] = useState(1000);
  const [hasChanges, setHasChanges] = useState(false);
  const [importJson, setImportJson] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [saveFlash, setSaveFlash] = useState(false);
  const [pushStatus, setPushStatus] = useState<'idle' | 'pushing' | 'success' | 'error'>('idle');
  const [activeSection, setActiveSection] = useState<'gen1' | 'rates' | 'economy' | 'echo' | 'simulation' | 'config' | 'analytics' | 'broadcast' | 'stripe' | 'drop_animations'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const s = params.get('section');
      if (s === 'drop_animations' || s === 'animations' || s === 'drops') return 'drop_animations';
      if (s && ['gen1', 'rates', 'economy', 'echo', 'simulation', 'config', 'analytics', 'broadcast', 'stripe', 'drop_animations'].includes(s)) {
        return s as any;
      }
    }
    return 'gen1';
  });

  // Live Echo Pool State
  const [liveEchoPool, setLiveEchoPool] = useState<EchoCard[]>([]);
  const [liveEchoStats, setLiveEchoStats] = useState<{ total: number; byRarity: Record<string, number>; byGeneration: Record<number, number> }>({
    total: 0,
    byRarity: {},
    byGeneration: {},
  });
  const [loadingEchoes, setLoadingEchoes] = useState(false);

  const refreshEchoes = useCallback(async () => {
    setLoadingEchoes(true);
    try {
      const res = await fetchLiveEchoPool();
      setLiveEchoPool(res.pool);
      setLiveEchoStats(res.stats);
    } catch (e) {
      console.error('Failed to load live echoes:', e);
    } finally {
      setLoadingEchoes(false);
    }
  }, []);

  useEffect(() => {
    if (authenticated && activeSection === 'echo') {
      refreshEchoes();
    }
  }, [authenticated, activeSection, refreshEchoes]);

  // Stripe Ledger State
  const [stripeOrders, setStripeOrders] = useState<any[]>([]);
  const [loadingStripeOrders, setLoadingStripeOrders] = useState(false);
  const [stripeVerifyingSession, setStripeVerifyingSession] = useState<string | null>(null);
  const [stripeFeedback, setStripeFeedback] = useState<{ success: boolean; message: string } | null>(null);

  // Broadcast Station State
  const [broadcastTitle, setBroadcastTitle] = useState('⚡ DAILY DROP TRANSMISSION');
  const [broadcastMessage, setBroadcastMessage] = useState('A new rhythm challenge has been unlocked in the vault. Complete with high accuracy to earn card drops.');
  const [broadcastCategory, setBroadcastCategory] = useState<AnnouncementCategory>('drop');
  const [broadcastPriority, setBroadcastPriority] = useState<AnnouncementPriority>('high');
  const [broadcastActionUrl, setBroadcastActionUrl] = useState('/daily');
  const [broadcastActionLabel, setBroadcastActionLabel] = useState('PLAY TODAY DROP');
  const [broadcastRewardType, setBroadcastRewardType] = useState<'tokens' | 'card' | 'none'>('none');
  const [broadcastRewardAmount, setBroadcastRewardAmount] = useState(0);
  const [broadcastExpiresHours, setBroadcastExpiresHours] = useState<number | null>(48);
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastFeedback, setBroadcastFeedback] = useState<{ success: boolean; message: string } | null>(null);
  const [broadcastList, setBroadcastList] = useState<SystemAnnouncement[]>([]);
  const [loadingBroadcastList, setLoadingBroadcastList] = useState(false);


  // Analytics States
  const [catalog, setCatalog] = useState<VaultCard[]>([]);
  const [usersList, setUsersList] = useState<any[]>([]);
  const [telemetryLogs, setTelemetryLogs] = useState<any[]>([]);
  /** Weekly contest songs by Audius track id, to name runs logged without a title. */
  const [contestTracks, setContestTracks] = useState<Record<string, { title: string; artist: string }>>({});
  const [filteredEvents, setFilteredEvents] = useState<any[]>([]);
  const [summaryStats, setSummaryStats] = useState({
    totalUsers: 0,
    members: 0,
    guests: 0,
    crawlers: 0,
    usersWithCards: 0,
    usersWithoutCards: 0,
    totalCards: 0,
    totalTokens: 0,
    totalBurns: 0
  });
  const [cardOwnerIds, setCardOwnerIds] = useState<Set<string>>(new Set());
  const [userCardFilter, setUserCardFilter] = useState<'all' | 'with_cards' | 'no_cards'>('all');
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [selectedUser, setSelectedUser] = useState<string>('all');
  const [selectedEventType, setSelectedEventType] = useState<string>('all');

  useEffect(() => {
    initAdminConfig().then(cfg => setConfig(cfg));
    fetchAllCards().then(cards => setCatalog(cards));
  }, []);

  const history = useMemo(() => getConfigHistory(), [config.version]);

  // Update config and mark as changed
  const updateConfig = useCallback((updater: (c: AdminConfig) => AdminConfig) => {
    setConfig(prev => {
      const next = updater(prev);
      setHasChanges(true);
      return next;
    });
  }, []);

  // Save config
  const handleSave = useCallback(async () => {
    const pass = sessionStorage.getItem('th3vault_admin_pass') || '';
    saveAdminConfig(config, pass);
    setHasChanges(false);
    setSaveFlash(true);
    setPushStatus('pushing');
    try {
      const { data, error } = await supabase.functions.invoke('vault-engine', {
        body: { action: 'updateAdminConfig', payload: { config, passphrase: pass } }
      });
      if (error || !data?.success) {
        console.warn('Backend updateAdminConfig error:', error || data);
        setPushStatus('error');
      } else {
        setPushStatus('success');
      }
    } catch (e) {
      console.warn('Backend updateAdminConfig exception:', e);
      setPushStatus('error');
    }
    setTimeout(() => {
      setSaveFlash(false);
      setPushStatus('idle');
    }, 2500);
  }, [config]);

  // Reset to defaults
  const handleReset = useCallback(() => {
    const defaults = resetAdminConfig();
    setConfig(defaults);
    setHasChanges(false);
  }, []);

  // Export
  const handleExport = useCallback(() => {
    const json = exportAdminConfig();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `th3vault-config-v${config.version}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [config]);

  // Import
  const handleImport = useCallback(() => {
    const result = importAdminConfig(importJson);
    if (result) {
      setConfig(result);
      setShowImport(false);
      setImportJson('');
      setHasChanges(false);
    }
  }, [importJson]);

  // Simulation
  const handleSimulate = useCallback(() => {
    const results = simulatePulls(activePackTab, simCount, true);
    setSimResults(results);
  }, [activePackTab, simCount]);

  // Rate change handler
  const handleRateChange = useCallback((pack: string, rarityIdx: number, value: number) => {
    updateConfig(c => {
      const newConfig = { ...c };
      newConfig.rollRates = { ...c.rollRates };
      const rates = [...(c.rollRates[pack] || [60, 25, 12, 3])];
      rates[rarityIdx] = value;
      newConfig.rollRates[pack] = rates;
      return newConfig;
    });
  }, [updateConfig]);

  // Get current rates for active pack
  const activeRates = useMemo(() => {
    return config.rollRates?.[activePackTab] || ROLL_RATES[activePackTab] || [60, 25, 12, 3];
  }, [config, activePackTab]);

  const loadAnalyticsData = useCallback(async () => {
    setLoadingAnalytics(true);
    const pass = sessionStorage.getItem('th3vault_admin_pass') || '';
    try {
      // 1. Fetch exact aggregate stats via RPC (uncapped by PostgREST 1000-row limit)
      let rpcSuccess = false;
      try {
        const { data: statsData, error: statsErr } = await supabase.rpc('get_user_card_stats');
        if (!statsErr && statsData) {
          setSummaryStats({
            totalUsers: Number(statsData.total_users) || 0,
            members: Number(statsData.members) || 0,
            guests: Number(statsData.guests) || 0,
            crawlers: Number(statsData.crawlers) || 0,
            usersWithCards: Number(statsData.users_with_cards) || 0,
            usersWithoutCards: Number(statsData.users_without_cards) || 0,
            totalCards: Number(statsData.total_cards) || 0,
            totalTokens: Number(statsData.total_tokens) || 0,
            totalBurns: Number(statsData.total_burns) || 0,
          });
          rpcSuccess = true;
        }
      } catch (e) {
        console.warn('Direct RPC get_user_card_stats failed, trying vault-engine:', e);
      }

      // 2. Fallback via vault-engine if direct RPC fails
      if (!rpcSuccess) {
        try {
          const { data: edgeRes } = await supabase.functions.invoke('vault-engine', {
            body: { action: 'getAnalyticsSummary', payload: { passphrase: pass } },
          });
          if (edgeRes?.success && edgeRes.stats) {
            setSummaryStats({
              totalUsers: Number(edgeRes.stats.total_users) || 0,
              members: Number(edgeRes.stats.members) || 0,
              guests: Number(edgeRes.stats.guests) || 0,
              crawlers: Number(edgeRes.stats.crawlers) || 0,
              usersWithCards: Number(edgeRes.stats.users_with_cards) || 0,
              usersWithoutCards: Number(edgeRes.stats.users_without_cards) || 0,
              totalCards: Number(edgeRes.stats.total_cards) || 0,
              totalTokens: Number(edgeRes.stats.total_tokens) || 0,
              totalBurns: Number(edgeRes.stats.total_burns) || 0,
            });
            rpcSuccess = true;
          }
        } catch (e) {
          console.warn('vault-engine getAnalyticsSummary fallback failed:', e);
        }
      }

      // 3. Fetch set of user IDs who currently own cards (for badges and directory filtering)
      try {
        const { data: ownerIds, error: ownerErr } = await supabase.rpc('get_card_owner_ids');
        if (!ownerErr && Array.isArray(ownerIds)) {
          setCardOwnerIds(new Set(ownerIds));
        }
      } catch (e) {
        console.warn('Failed to load card owner IDs:', e);
      }

      // 4. Fetch users list with exact count (uncapped total count header)
      // People only, marked member or guest. Anyone but an admin account falls back to the plain list.
      const { data: people } = await supabase.rpc('admin_accounts');
      let users: any[] | null = Array.isArray(people) ? people : null;
      let exactUserCount: number | null = null;
      if (!users) {
        const { data, count, error: usersErr } = await supabase
          .from('profiles')
          .select('*', { count: 'exact' })
          .order('created_at', { ascending: false })
          .limit(1000);
        if (usersErr) throw usersErr;
        users = data;
        exactUserCount = count;
      }
      setUsersList(users || []);

      // If neither RPC nor vault-engine succeeded, fallback to basic count
      if (!rpcSuccess) {
        const { count: cardCount } = await supabase
          .from('vault_collections')
          .select('*', { count: 'exact', head: true });

        const totalTokens = (users || []).reduce((sum, u) => sum + (u.tokens || 0), 0);
        const totalBurns = (users || []).reduce((sum, u) => sum + (u.total_burns || 0), 0);

        setSummaryStats(prev => ({
          ...prev,
          totalUsers: exactUserCount ?? (users?.length || 0),
          totalCards: cardCount || 0,
          totalTokens,
          totalBurns,
        }));
      }

      // 5. Fetch telemetry events
      const validTypes = [
        'pack_purchase', 'game_end', 'card_burn', 'daily_claim', 
        'targeted_pull', 'rarity_upgrade', 'duplicate_fusion', 
        'nft_mint', 'bonus_code_redeem', 'invite_redeem'
      ];
      
      const { data: events, error: eventsErr } = await supabase
        .from('telemetry_events')
        .select('*')
        .in('event_type', validTypes)
        .order('created_at', { ascending: false })
        .limit(200);

      if (eventsErr) throw eventsErr;
      setTelemetryLogs(events || []);

      const { data: contests } = await supabase.from('audius_weekly_contests').select('tracks');
      const named: Record<string, { title: string; artist: string }> = {};
      for (const c of contests || []) for (const t of c.tracks || []) named[t.id] = { title: t.title, artist: t.artist };
      setContestTracks(named);
    } catch (err) {
      console.error('Failed to load admin analytics:', err);
    } finally {
      setLoadingAnalytics(false);
    }
  }, []);

  useEffect(() => {
    if (activeSection === 'analytics') {
      loadAnalyticsData();
    }
  }, [activeSection, loadAnalyticsData]);

  // Broadcast Station Handlers
  const loadBroadcastList = useCallback(async () => {
    setLoadingBroadcastList(true);
    const pass = sessionStorage.getItem('th3vault_admin_pass') || '';
    try {
      // 1. Try vault-engine (service role bypasses RLS so inactive broadcasts are visible)
      const { data: edgeData, error: edgeError } = await supabase.functions.invoke('vault-engine', {
        body: {
          action: 'getAdminAnnouncements',
          payload: { passphrase: pass },
        },
      });

      if (!edgeError && edgeData?.success && Array.isArray(edgeData.announcements)) {
        setBroadcastList(edgeData.announcements);
        return;
      }

      // 2. Fallback to direct client select
      const { data, error } = await supabase
        .from('system_announcements')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setBroadcastList(data || []);
    } catch (err: any) {
      console.error('Failed to load broadcasts:', err);
    } finally {
      setLoadingBroadcastList(false);
    }
  }, []);

  useEffect(() => {
    if (activeSection === 'broadcast') {
      loadBroadcastList();
    }
  }, [activeSection, loadBroadcastList]);

  // Stripe Orders Handlers
  const loadStripeOrders = useCallback(async () => {
    setLoadingStripeOrders(true);
    try {
      const { data, error } = await supabase
        .from('stripe_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      setStripeOrders(data || []);
    } catch (err: any) {
      console.error('Failed to load stripe orders:', err);
    } finally {
      setLoadingStripeOrders(false);
    }
  }, []);

  useEffect(() => {
    if (activeSection === 'stripe') {
      loadStripeOrders();
    }
  }, [activeSection, loadStripeOrders]);

  const stripeStats = useMemo(() => {
    const totalVolumeCents = stripeOrders
      .filter(o => o.status === 'completed')
      .reduce((sum, o) => sum + (o.amount_cents || 0), 0);
    const completedCount = stripeOrders.filter(o => o.status === 'completed').length;
    const pendingCount = stripeOrders.filter(o => o.status === 'pending').length;
    const cardsMintedCount = stripeOrders.reduce((sum, o) => {
      if (Array.isArray(o.cards_minted)) return sum + o.cards_minted.length;
      return sum;
    }, 0);
    return {
      totalVolumeUsd: (totalVolumeCents / 100).toFixed(2),
      completedCount,
      pendingCount,
      cardsMintedCount,
      totalOrders: stripeOrders.length,
    };
  }, [stripeOrders]);

  const handleVerifyStripeSession = async (sessionId: string) => {
    setStripeVerifyingSession(sessionId);
    setStripeFeedback(null);
    try {
      const { data, error } = await supabase.functions.invoke('vault-engine', {
        body: {
          action: 'verifyStripeSession',
          payload: { sessionId },
        },
      });
      if (error || !data?.success) {
        throw new Error(error?.message || data?.error || 'Verification failed');
      }
      setStripeFeedback({ success: true, message: `Session verified & cards minted!` });
      await loadStripeOrders();
    } catch (err: any) {
      setStripeFeedback({ success: false, message: err.message || 'Verification error' });
    } finally {
      setStripeVerifyingSession(null);
      setTimeout(() => setStripeFeedback(null), 4000);
    }
  };

  const handleTestCheckout = async (category: string, size: string) => {
    try {
      const res = await createStripeCheckoutSession(category as any, size as any);
      if (res.success && res.checkoutUrl) {
        await redirectToStripeCheckout(res.checkoutUrl);
      } else {
        alert(res.error || 'Failed to initialize Stripe checkout');
      }
    } catch (err: any) {
      alert(err.message || 'Failed to start Stripe checkout');
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastTitle.trim() || !broadcastMessage.trim()) return;

    setBroadcastSending(true);
    setBroadcastFeedback(null);
    const pass = sessionStorage.getItem('th3vault_admin_pass') || '';

    try {
      let expiresAt: string | null = null;
      if (broadcastExpiresHours && broadcastExpiresHours > 0) {
        const exp = new Date(Date.now() + broadcastExpiresHours * 3600 * 1000);
        expiresAt = exp.toISOString();
      }

      const announcementPayload = {
        title: broadcastTitle.trim(),
        message: broadcastMessage.trim(),
        category: broadcastCategory,
        priority: broadcastPriority,
        action_url: broadcastActionUrl.trim() || null,
        action_label: broadcastActionLabel.trim() || null,
        reward_type: broadcastRewardType,
        reward_amount: broadcastRewardAmount,
        is_active: true,
        expires_at: expiresAt,
      };

      // 1. Primary: invoke vault-engine backend (service role bypasses RLS)
      const { data: edgeData, error: edgeError } = await supabase.functions.invoke('vault-engine', {
        body: {
          action: 'broadcastAnnouncement',
          payload: { announcement: announcementPayload, passphrase: pass },
        },
      });

      if (edgeError || !edgeData?.success) {
        // 2. Fallback: direct table insert (works if user has Supabase admin auth)
        const { error: directError } = await supabase
          .from('system_announcements')
          .insert(announcementPayload)
          .select('*')
          .single();

        if (directError) {
          throw new Error(edgeData?.error || edgeError?.message || directError.message);
        }
      }

      setBroadcastFeedback({
        success: true,
        message: `Transmission "${broadcastTitle}" broadcasted live to all users!`,
      });
      loadBroadcastList();
      setTimeout(() => setBroadcastFeedback(null), 4000);
    } catch (err: any) {
      console.error('Error broadcasting message:', err);
      setBroadcastFeedback({
        success: false,
        message: err.message || 'Failed to dispatch broadcast transmission.',
      });
    } finally {
      setBroadcastSending(false);
    }
  };

  const handleToggleBroadcastActive = async (id: string, currentActive: boolean) => {
    const pass = sessionStorage.getItem('th3vault_admin_pass') || '';
    try {
      // 1. Primary: invoke vault-engine
      const { data: edgeData, error: edgeError } = await supabase.functions.invoke('vault-engine', {
        body: {
          action: 'toggleAnnouncement',
          payload: { id, is_active: !currentActive, passphrase: pass },
        },
      });

      if (edgeError || !edgeData?.success) {
        // 2. Fallback: direct table update
        const { error: directError } = await supabase
          .from('system_announcements')
          .update({ is_active: !currentActive })
          .eq('id', id);

        if (directError) throw directError;
      }
      setBroadcastList(prev => prev.map(b => b.id === id ? { ...b, is_active: !currentActive } : b));
    } catch (err: any) {
      console.error('Error toggling broadcast:', err);
    }
  };

  const handleDeleteBroadcast = async (id: string) => {
    if (!window.confirm('Delete this broadcast transmission permanently?')) return;
    const pass = sessionStorage.getItem('th3vault_admin_pass') || '';
    try {
      // 1. Primary: invoke vault-engine
      const { data: edgeData, error: edgeError } = await supabase.functions.invoke('vault-engine', {
        body: {
          action: 'deleteAnnouncement',
          payload: { id, passphrase: pass },
        },
      });

      if (edgeError || !edgeData?.success) {
        // 2. Fallback: direct table delete
        const { error: directError } = await supabase
          .from('system_announcements')
          .delete()
          .eq('id', id);

        if (directError) throw directError;
      }
      setBroadcastList(prev => prev.filter(b => b.id !== id));
    } catch (err: any) {
      console.error('Error deleting broadcast:', err);
    }
  };

  useEffect(() => {
    let filtered = telemetryLogs;
    if (selectedUser !== 'all') {
      filtered = filtered.filter(e => e.user_id === selectedUser);
    }
    if (selectedEventType !== 'all') {
      filtered = filtered.filter(e => e.event_type === selectedEventType);
    }
    setFilteredEvents(filtered);
  }, [telemetryLogs, selectedUser, selectedEventType]);

  const filteredUsersList = useMemo(() => {
    return usersList.filter(user => {
      if (userCardFilter === 'with_cards') return cardOwnerIds.has(user.id);
      if (userCardFilter === 'no_cards') return !cardOwnerIds.has(user.id);
      return true;
    });
  }, [usersList, userCardFilter, cardOwnerIds]);

  const formatEventDetails = (type: string, payload: any) => {
    if (!payload) return '—';
    switch (type) {
      case 'game_end': {
        const song = parseSongId(payload.songId);
        const logged = payload.songTitle?.replace(/ \(Deluxe\)$/, '');
        let songTitle: string;
        if (song.kind === 'day') {
          songTitle = catalog.find(c => c.day === song.day)?.title || logged || `Day ${song.day}`;
        } else if (song.kind === 'contest') {
          const t = contestTracks[song.trackId];
          songTitle = `${t?.title || logged || song.trackId}${t?.artist || payload.artist ? ` by ${t?.artist || payload.artist}` : ''} [Audius Weekly]`;
        } else if (song.kind === 'beyond') {
          songTitle = `${logged || song.slug.replace(/-/g, ' ')} [Beyond 365]`;
        } else {
          songTitle = logged || payload.songId || 'unknown';
        }
        if (song.deluxe) songTitle += ' (Deluxe)';
        return `Song: "${songTitle}" | Score: ${payload.score?.toLocaleString() || 0} (${payload.accuracy || 0}%) | Medal: ${payload.medal || 'None'}`;
      }
      case 'card_burn':
        return `Burned ${String(payload.rarity).toUpperCase()} for +${payload.tokensEarned || 0} V⚡${payload.willEcho ? ' (Echoed)' : ''}`;
      case 'pack_purchase':
        return `Ripped ${String(payload.packType).toUpperCase()} pack (${payload.count || 1} cards)`;
      case 'daily_claim':
        return `Claimed Day ${payload.day} drop (${String(payload.rarity).toUpperCase()})`;
      case 'targeted_pull':
        return `Targeted Day ${payload.day} pull (Cost: ${payload.cost || 0} V⚡)`;
      case 'rarity_upgrade':
        return `Upgraded card to ${String(payload.to || 'rare').toUpperCase()}`;
      case 'duplicate_fusion':
        return `Fused duplicates into ${String(payload.to || 'rare').toUpperCase()}`;
      case 'nft_mint':
        return `Minted card #${payload.cardId?.replace('card-', '').replace('day-', '') || ''} | TX: ${payload.txHash ? `${payload.txHash.slice(0, 8)}...` : 'Success'}`;
      case 'bonus_code_redeem':
        return `Redeemed code for ${String(payload.rewardType).toUpperCase()}`;
      default:
        return JSON.stringify(payload);
    }
  };

  const rateSum = useMemo(() => activeRates.reduce((a: number, b: number) => a + b, 0), [activeRates]);

  if (!authenticated) {
    return (
      <div className="admin-page">
        <AdminGate onAuthenticate={() => setAuthenticated(true)} />
      </div>
    );
  }

  return (
    <div className="admin-page">
      <h1 className="admin-title">PIM admin</h1>
      <nav className="admin-nav" aria-label="Admin">
        {([
          ['Gen 1', [['gen1', 'Overview'], ['stripe', 'Orders'], ['analytics', 'Players'], ['broadcast', 'Announce']]],
          ['Settings', [['rates', 'Reward odds'], ['economy', 'Sparks'], ['echo', 'Echoes'], ['simulation', 'Simulator'], ['config', 'Backup'], ['drop_animations', 'Animations']]],
        ] as const).map(([group, tabs]) => (
          <div key={group}>
            <span>{group}</span>
            {tabs.map(([key, label]) => (
              <button key={key} type="button" aria-current={activeSection === key ? 'page' : undefined} onClick={() => setActiveSection(key)}>{label}</button>
            ))}
            {group === 'Settings' && <><a href="/admin/editor">Chart editor</a><a href="/admin/card-designs">Card designs</a></>}
          </div>
        ))}
      </nav>

      {activeSection === 'gen1' && <Gen1Dashboard passphrase={sessionStorage.getItem('th3vault_admin_pass')} />}

      {/* ===== SECTION: DROP RATES ===== */}
      {activeSection === 'rates' && (
        <div className="admin-panel" style={{ '--panel-accent': '#ff3800' } as React.CSSProperties}>
          <div className="admin-panel-header">
            <h2>Drop Rate Editor</h2>
            <div style={{
              marginLeft: 'auto',
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '9px',
              opacity: 0.5,
            }}>
              SUM: {rateSum.toFixed(1)}%
              {Math.abs(rateSum - 100) > 0.5 && (
                <span style={{ color: '#ff3800', marginLeft: '8px' }}>⚠ MUST = 100%</span>
              )}
            </div>
          </div>
          <div className="admin-panel-body">
            {/* Pack Tabs */}
            <div className="pack-tabs" style={{ marginBottom: '20px' }}>
              {PACK_KEYS.map(key => (
                <button
                  key={key}
                  className={`pack-tab ${activePackTab === key ? 'active' : ''}`}
                  onClick={() => { setActivePackTab(key); setSimResults(null); }}
                >
                  {PACK_LABELS[key] || key.toUpperCase()}
                </button>
              ))}
            </div>

            {/* Rate visualization bar */}
            <div style={{ marginBottom: '24px' }}>
              <RateBar rates={activeRates} />
            </div>

            {/* Sliders for each rarity */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {RARITIES.map((r, i) => {
                if (i >= activeRates.length && (activeRates[i] || 0) === 0) return null;
                const val = activeRates[i] || 0;
                return (
                  <div key={r} style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                    <div style={{
                      width: '80px',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '10px',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      color: RARITY_COLORS[r],
                    }}>
                      {r}
                    </div>
                    <input
                      type="range"
                      className="admin-slider"
                      min={0}
                      max={100}
                      step={0.5}
                      value={val}
                      onChange={(e) => handleRateChange(activePackTab, i, Number(e.target.value))}
                      style={{
                        '--slider-color': RARITY_COLORS[r],
                        '--slider-glow': `${RARITY_COLORS[r]}66`,
                        flex: 1,
                      } as React.CSSProperties}
                    />
                    <input
                      type="number"
                      className="admin-input"
                      value={val}
                      onChange={(e) => handleRateChange(activePackTab, i, Number(e.target.value))}
                      min={0}
                      max={100}
                      step={0.5}
                      style={{ width: '60px' }}
                    />
                    <span style={{
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '10px',
                      opacity: 0.4,
                    }}>%</span>
                  </div>
                );
              })}
            </div>

            {/* Proof rates (if applicable) */}
            {config.proofRates?.[activePackTab] !== undefined && (
              <div style={{ marginTop: '24px', padding: '16px', border: '1px solid rgba(196,77,255,0.2)', background: 'rgba(196,77,255,0.03)' }}>
                <div style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '9px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.1em',
                  color: '#c44dff',
                  marginBottom: '12px',
                }}>
                  🔮 Proof Rate (Phase 1)
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <input
                    type="range"
                    className="admin-slider"
                    min={0}
                    max={25}
                    step={0.5}
                    value={config.proofRates[activePackTab]}
                    onChange={(e) => updateConfig(c => ({
                      ...c,
                      proofRates: { ...c.proofRates, [activePackTab]: Number(e.target.value) },
                    }))}
                    style={{
                      '--slider-color': '#c44dff',
                      '--slider-glow': 'rgba(196,77,255,0.5)',
                      flex: 1,
                    } as React.CSSProperties}
                  />
                  <input
                    type="number"
                    className="admin-input"
                    value={config.proofRates[activePackTab]}
                    onChange={(e) => updateConfig(c => ({
                      ...c,
                      proofRates: { ...c.proofRates, [activePackTab]: Number(e.target.value) },
                    }))}
                    min={0}
                    max={25}
                    step={0.5}
                    style={{ width: '60px' }}
                  />
                  <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.4 }}>%</span>
                </div>
              </div>
            )}

            {/* Daily Claim Rates */}
            <div style={{ marginTop: '24px' }}>
              <div style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '16px',
                textTransform: 'uppercase',
                marginBottom: '16px',
              }}>
                Daily Claim Rates
              </div>

              <div className="admin-grid-2">
                {/* Standard Day */}
                <div style={{ padding: '12px', border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(0,0,0,0.2)' }}>
                  <div style={{
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '9px',
                    textTransform: 'uppercase',
                    letterSpacing: '0.1em',
                    opacity: 0.5,
                    marginBottom: '12px',
                  }}>
                    Standard Day
                  </div>
                  {RARITIES.slice(0, 4).map((r, i) => (
                    <div key={r} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                      <span style={{ width: '60px', fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', color: RARITY_COLORS[r], fontWeight: 700, textTransform: 'uppercase' }}>
                        {r.slice(0, 4)}
                      </span>
                      <input
                        type="number"
                        className="admin-input"
                        value={config.dailyClaimRates.standard[i] || 0}
                        onChange={(e) => updateConfig(c => {
                          const rates = [...c.dailyClaimRates.standard];
                          rates[i] = Number(e.target.value);
                          return { ...c, dailyClaimRates: { ...c.dailyClaimRates, standard: rates } };
                        })}
                        min={0} max={100} step={1}
                        style={{ width: '50px' }}
                      />
                      <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.4 }}>%</span>
                    </div>
                  ))}
                </div>

                {/* Featured Day */}
                <div style={{ padding: '12px', border: '1px solid rgba(255,215,0,0.15)', background: 'rgba(255,215,0,0.02)' }}>
                  <div style={{
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '9px',
                    textTransform: 'uppercase',
                    letterSpacing: '0.1em',
                    color: '#ffd700',
                    marginBottom: '12px',
                  }}>
                    ⭐ Featured Day
                  </div>
                  {RARITIES.map((r, i) => (
                    <div key={r} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                      <span style={{ width: '60px', fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', color: RARITY_COLORS[r], fontWeight: 700, textTransform: 'uppercase' }}>
                        {r.slice(0, 4)}
                      </span>
                      <input
                        type="number"
                        className="admin-input"
                        value={config.dailyClaimRates.featured[i] || 0}
                        onChange={(e) => updateConfig(c => {
                          const rates = [...c.dailyClaimRates.featured];
                          rates[i] = Number(e.target.value);
                          return { ...c, dailyClaimRates: { ...c.dailyClaimRates, featured: rates } };
                        })}
                        min={0} max={100} step={1}
                        style={{ width: '50px' }}
                      />
                      <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.4 }}>%</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===== SECTION: ECONOMY ===== */}
      {activeSection === 'economy' && (
        <div className="admin-panel" style={{ '--panel-accent': '#ffb800' } as React.CSSProperties}>
          <div className="admin-panel-header">
            <h2>Economy Tuning</h2>
          </div>
          <div className="admin-panel-body">
            {/* Token Values */}
            <div style={{ marginBottom: '24px' }}>
              <div style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '16px',
                textTransform: 'uppercase',
                marginBottom: '16px',
              }}>
                Token Burn Values (V⚡)
              </div>
              <div className="admin-grid-3" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
                {RARITIES.map(r => (
                  <div key={r} className="stat-readout" style={{ '--stat-color': RARITY_COLORS[r] } as React.CSSProperties}>
                    <input
                      type="number"
                      className="admin-input"
                      value={config.tokenValues[r]}
                      onChange={(e) => updateConfig(c => ({
                        ...c,
                        tokenValues: { ...c.tokenValues, [r]: Number(e.target.value) },
                      }))}
                      min={0}
                      style={{ width: '70px', textAlign: 'center', fontSize: '18px', fontFamily: '"Impact", sans-serif', background: 'transparent', border: 'none', color: RARITY_COLORS[r] }}
                    />
                    <div className="stat-label">{r}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Supply Caps */}
            <div style={{ marginBottom: '24px' }}>
              <div style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '16px',
                textTransform: 'uppercase',
                marginBottom: '16px',
              }}>
                Supply Caps (Max Editions)
              </div>
              <div className="admin-grid-3" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
                {RARITIES.map(r => (
                  <div key={r} className="stat-readout" style={{ '--stat-color': RARITY_COLORS[r] } as React.CSSProperties}>
                    <input
                      type="number"
                      className="admin-input"
                      value={config.supplyCaps[r]}
                      onChange={(e) => updateConfig(c => ({
                        ...c,
                        supplyCaps: { ...c.supplyCaps, [r]: Number(e.target.value) },
                      }))}
                      min={1}
                      style={{ width: '70px', textAlign: 'center', fontSize: '18px', fontFamily: '"Impact", sans-serif', background: 'transparent', border: 'none', color: RARITY_COLORS[r] }}
                    />
                    <div className="stat-label">{r}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* General Economy Settings */}
            <div className="admin-grid-2">
              {/* Ultra Reward */}
              <div style={{ padding: '16px', border: '1px solid rgba(255,215,0,0.15)', background: 'rgba(255,215,0,0.02)' }}>
                <div style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '9px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.1em',
                  color: '#ffd700',
                  marginBottom: '12px',
                }}>
                  🌟 Ultra Reward Settings
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.6 }}>Chance</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <input
                        type="number"
                        className="admin-input"
                        value={(config.ultraRewardChance * 100).toFixed(1)}
                        onChange={(e) => updateConfig(c => ({ ...c, ultraRewardChance: Number(e.target.value) / 100 }))}
                        min={0} max={10} step={0.1}
                        style={{ width: '60px' }}
                      />
                      <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.4 }}>%</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.6 }}>Max Total</span>
                    <input
                      type="number"
                      className="admin-input"
                      value={config.ultraRewardMax}
                      onChange={(e) => updateConfig(c => ({ ...c, ultraRewardMax: Number(e.target.value) }))}
                      min={0} max={100}
                      style={{ width: '60px' }}
                    />
                  </div>
                </div>
              </div>

              {/* Daily Limits & Token Cost */}
              <div style={{ padding: '16px', border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(0,0,0,0.2)' }}>
                <div style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '9px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.1em',
                  opacity: 0.5,
                  marginBottom: '12px',
                }}>
                  Limits & Pricing
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.6 }}>Daily Standard</span>
                    <input
                      type="number"
                      className="admin-input"
                      value={config.dailyStandardLimit}
                      onChange={(e) => updateConfig(c => ({ ...c, dailyStandardLimit: Number(e.target.value) }))}
                      min={1}
                      style={{ width: '60px' }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.6 }}>Daily Premium</span>
                    <input
                      type="number"
                      className="admin-input"
                      value={config.dailyPremiumLimit}
                      onChange={(e) => updateConfig(c => ({ ...c, dailyPremiumLimit: Number(e.target.value) }))}
                      min={1}
                      style={{ width: '60px' }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.6 }}>Daily Token Packs</span>
                    <input
                      type="number"
                      className="admin-input"
                      value={config.dailyTokenLimit || 15}
                      onChange={(e) => updateConfig(c => ({ ...c, dailyTokenLimit: Number(e.target.value) }))}
                      min={1}
                      style={{ width: '60px' }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.6 }}>Token Pack Cost</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <input
                        type="number"
                        className="admin-input"
                        value={config.tokenPackCost}
                        onChange={(e) => updateConfig(c => ({ ...c, tokenPackCost: Number(e.target.value) }))}
                        min={1}
                        style={{ width: '70px' }}
                      />
                      <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.4 }}>V⚡</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.6 }}>Targeted Pull Cost</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <input
                        type="number"
                        className="admin-input"
                        value={config.targetedPullCost || 275}
                        onChange={(e) => updateConfig(c => ({ ...c, targetedPullCost: Number(e.target.value) }))}
                        min={1}
                        style={{ width: '70px' }}
                      />
                      <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.4 }}>V⚡</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Token Pack Rates */}
            <div style={{ marginTop: '24px' }}>
              <div style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '16px',
                textTransform: 'uppercase',
                marginBottom: '16px',
              }}>
                Token Pack Roll Rates
              </div>
              <RateBar rates={config.tokenPackRates} />
              <div style={{ display: 'flex', gap: '12px', marginTop: '12px' }}>
                {RARITIES.map((r, i) => (
                  <div key={r} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                    <input
                      type="number"
                      className="admin-input"
                      value={config.tokenPackRates[i] || 0}
                      onChange={(e) => updateConfig(c => {
                        const rates = [...c.tokenPackRates];
                        rates[i] = Number(e.target.value);
                        return { ...c, tokenPackRates: rates };
                      })}
                      min={0} max={100} step={1}
                      style={{ width: '50px', textAlign: 'center' }}
                    />
                    <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', color: RARITY_COLORS[r], textTransform: 'uppercase' }}>{r.slice(0, 3)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===== SECTION: SIMULATION ===== */}
      {activeSection === 'simulation' && (
        <div className="admin-panel" style={{ '--panel-accent': '#4d8fff' } as React.CSSProperties}>
          <div className="admin-panel-header">
            <h2>Pull Simulation</h2>
          </div>
          <div className="admin-panel-body">
            {/* Controls */}
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap' }}>
              <div className="pack-tabs">
                {PACK_KEYS.map(key => (
                  <button
                    key={key}
                    className={`pack-tab ${activePackTab === key ? 'active' : ''}`}
                    onClick={() => { setActivePackTab(key); setSimResults(null); }}
                  >
                    {PACK_LABELS[key] || key.toUpperCase()}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginLeft: 'auto' }}>
                <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.5 }}>PULLS:</span>
                {[100, 1000, 10000].map(n => (
                  <button
                    key={n}
                    onClick={() => setSimCount(n)}
                    style={{
                      padding: '4px 10px',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '10px',
                      fontWeight: simCount === n ? 700 : 400,
                      background: simCount === n ? 'rgba(77,143,255,0.15)' : 'transparent',
                      border: `1px solid ${simCount === n ? 'rgba(77,143,255,0.3)' : 'rgba(255,255,255,0.08)'}`,
                      color: simCount === n ? '#4d8fff' : 'var(--color-text-muted)',
                      cursor: 'pointer',
                    }}
                  >
                    {n.toLocaleString()}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={handleSimulate}
              className="config-btn primary"
              style={{ width: '100%', marginBottom: '20px', fontSize: '14px', padding: '12px' }}
            >
              🎲 SIMULATE {simCount.toLocaleString()} PULLS — {PACK_LABELS[activePackTab] || activePackTab.toUpperCase()} PACK
            </button>

            {/* Results */}
            {simResults && (
              <div>
                <SimulationChart results={simResults} total={simCount} />

                {/* Detailed breakdown */}
                <table className="admin-table" style={{ marginTop: '16px' }}>
                  <thead>
                    <tr>
                      <th>Rarity</th>
                      <th>Expected</th>
                      <th>Actual</th>
                      <th>Count</th>
                      <th>Δ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {RARITIES.map((r, i) => {
                      const expected = activeRates[i] || 0;
                      const actual = ((simResults[r] || 0) / simCount) * 100;
                      const delta = actual - expected;
                      return (
                        <tr key={r}>
                          <td style={{ color: RARITY_COLORS[r], fontWeight: 700, textTransform: 'uppercase' }}>{r}</td>
                          <td>{expected.toFixed(1)}%</td>
                          <td style={{ fontWeight: 700 }}>{actual.toFixed(2)}%</td>
                          <td>{(simResults[r] || 0).toLocaleString()}</td>
                          <td style={{
                            color: Math.abs(delta) < 1 ? '#00d4aa' : Math.abs(delta) < 3 ? '#ffb800' : '#ff3800',
                            fontWeight: 700,
                          }}>
                            {delta >= 0 ? '+' : ''}{delta.toFixed(2)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {/* EV Calculation */}
                <div style={{ marginTop: '16px', padding: '12px', border: '1px solid rgba(255,153,0,0.15)', background: 'rgba(255,153,0,0.03)' }}>
                  <div style={{
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '9px',
                    textTransform: 'uppercase',
                    letterSpacing: '0.1em',
                    color: '#ff9900',
                    marginBottom: '8px',
                  }}>
                    Expected Value per Card
                  </div>
                  <div style={{
                    fontFamily: '"Impact", "Arial Black", sans-serif',
                    fontSize: '24px',
                    color: '#ff9900',
                  }}>
                    {(() => {
                      let ev = 0;
                      RARITIES.forEach((r, i) => {
                        const rate = (activeRates[i] || 0) / 100;
                        ev += rate * config.tokenValues[r];
                      });
                      return ev.toFixed(1);
                    })()}{' '}
                    <span style={{ fontSize: '14px', opacity: 0.6 }}>V⚡</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===== SECTION: ECHO SYSTEM ===== */}
      {activeSection === 'echo' && (
        <div className="admin-panel" style={{ '--panel-accent': '#00d4aa' } as React.CSSProperties}>
          <div className="admin-panel-header">
            <h2>◎ Echo System</h2>
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '9px',
                color: config.echoSystem.enabled ? '#00d4aa' : 'rgba(255,255,255,0.3)',
              }}>
                {config.echoSystem.enabled ? 'ENABLED' : 'DISABLED'}
              </span>
              <Toggle
                on={config.echoSystem.enabled}
                onToggle={() => updateConfig(c => ({
                  ...c,
                  echoSystem: { ...c.echoSystem, enabled: !c.echoSystem.enabled },
                }))}
              />
            </div>
          </div>
          <div className="admin-panel-body">
            {/* Core Controls */}
            <div className="admin-grid-2">
              {/* Echo Chance */}
              <div style={{ padding: '16px', border: '1px solid rgba(0,212,170,0.15)', background: 'rgba(0,212,170,0.03)' }}>
                <div style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '9px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.1em',
                  color: '#00d4aa',
                  marginBottom: '12px',
                }}>
                  ◎ Echo Pull Chance
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <input
                    type="range"
                    className="admin-slider"
                    min={0} max={50} step={1}
                    value={config.echoSystem.echoChance}
                    onChange={(e) => updateConfig(c => ({
                      ...c,
                      echoSystem: { ...c.echoSystem, echoChance: Number(e.target.value) },
                    }))}
                    style={{ '--slider-color': '#00d4aa', '--slider-glow': 'rgba(0,212,170,0.5)', flex: 1 } as React.CSSProperties}
                  />
                  <input
                    type="number"
                    className="admin-input"
                    value={config.echoSystem.echoChance}
                    onChange={(e) => updateConfig(c => ({
                      ...c,
                      echoSystem: { ...c.echoSystem, echoChance: Number(e.target.value) },
                    }))}
                    min={0} max={50} step={1}
                    style={{ width: '50px' }}
                  />
                  <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.4 }}>%</span>
                </div>
                <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', opacity: 0.4, marginTop: '6px' }}>
                  % chance each pack pull draws from echo pool (packs only, no daily)
                </div>
              </div>

              {/* Token Split */}
              <div style={{ padding: '16px', border: '1px solid rgba(255,153,0,0.15)', background: 'rgba(255,153,0,0.03)' }}>
                <div style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '9px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.1em',
                  color: '#ff9900',
                  marginBottom: '12px',
                }}>
                  ⚡ Token Split %
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <input
                    type="range"
                    className="admin-slider"
                    min={10} max={90} step={5}
                    value={config.echoSystem.tokenSplitPercent}
                    onChange={(e) => updateConfig(c => ({
                      ...c,
                      echoSystem: { ...c.echoSystem, tokenSplitPercent: Number(e.target.value) },
                    }))}
                    style={{ '--slider-color': '#ff9900', '--slider-glow': 'rgba(255,153,0,0.5)', flex: 1 } as React.CSSProperties}
                  />
                  <input
                    type="number"
                    className="admin-input"
                    value={config.echoSystem.tokenSplitPercent}
                    onChange={(e) => updateConfig(c => ({
                      ...c,
                      echoSystem: { ...c.echoSystem, tokenSplitPercent: Number(e.target.value) },
                    }))}
                    min={10} max={90} step={5}
                    style={{ width: '50px' }}
                  />
                  <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.4 }}>%</span>
                </div>
                <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', opacity: 0.4, marginTop: '6px' }}>
                  % of burn value kept as V⚡ tokens (rest becomes echo)
                </div>
              </div>
            </div>

            {/* Generation Value Multipliers */}
            <div style={{ marginTop: '24px' }}>
              <div style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '16px',
                textTransform: 'uppercase',
                marginBottom: '16px',
              }}>
                Generation Value Multipliers
              </div>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                {[
                  { key: 'gen1ValueMultiplier' as const, label: 'GEN 1', defaultVal: 0.6, color: '#00d4aa' },
                  { key: 'gen2ValueMultiplier' as const, label: 'GEN 2', defaultVal: 0.3, color: '#4d8fff' },
                  { key: 'gen3ValueMultiplier' as const, label: 'GEN 3+', defaultVal: 0.1, color: '#7a8090' },
                ].map(gen => (
                  <div key={gen.key} style={{
                    flex: 1, minWidth: '100px',
                    padding: '12px', border: `1px solid ${gen.color}22`,
                    background: `${gen.color}05`,
                    textAlign: 'center',
                  }}>
                    <div style={{
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '10px', fontWeight: 700,
                      color: gen.color,
                      marginBottom: '8px',
                    }}>{gen.label}</div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                      <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.5 }}>×</span>
                      <input
                        type="number"
                        className="admin-input"
                        value={config.echoSystem[gen.key]}
                        onChange={(e) => updateConfig(c => ({
                          ...c,
                          echoSystem: { ...c.echoSystem, [gen.key]: Number(e.target.value) },
                        }))}
                        min={0} max={1} step={0.05}
                        style={{ width: '55px', textAlign: 'center' }}
                      />
                    </div>
                    <div style={{
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '8px', opacity: 0.3, marginTop: '4px',
                    }}>
                      = {Math.round((config.echoSystem[gen.key]) * 100)}% value
                    </div>
                  </div>
                ))}

                {/* Max Generation */}
                <div style={{
                  flex: 1, minWidth: '100px',
                  padding: '12px', border: '1px solid rgba(255,56,0,0.2)',
                  background: 'rgba(255,56,0,0.03)',
                  textAlign: 'center',
                }}>
                  <div style={{
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '10px', fontWeight: 700,
                    color: '#ff3800',
                    marginBottom: '8px',
                  }}>MAX GEN</div>
                  <input
                    type="number"
                    className="admin-input"
                    value={config.echoSystem.maxGeneration}
                    onChange={(e) => updateConfig(c => ({
                      ...c,
                      echoSystem: { ...c.echoSystem, maxGeneration: Number(e.target.value) },
                    }))}
                    min={1} max={10} step={1}
                    style={{ width: '55px', textAlign: 'center' }}
                  />
                  <div style={{
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '8px', opacity: 0.3, marginTop: '4px',
                  }}>
                    entropy death
                  </div>
                </div>
              </div>
            </div>

            {/* Echo Pool Stats */}
            <div style={{ marginTop: '24px', padding: '16px', border: '1px solid rgba(0,212,170,0.15)', background: 'rgba(0,0,0,0.3)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <div>
                  <div style={{
                    fontFamily: '"Impact", "Arial Black", sans-serif',
                    fontSize: '16px',
                    textTransform: 'uppercase',
                  }}>
                    Echo Pool Status
                  </div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', opacity: 0.4 }}>
                    Live fractured cards cycling in pack pool
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => refreshEchoes()}
                    disabled={loadingEchoes}
                    style={{
                      padding: '6px 14px',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '9px', fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                      background: 'rgba(0,212,170,0.1)',
                      border: '1px solid rgba(0,212,170,0.3)',
                      color: '#00d4aa',
                      cursor: loadingEchoes ? 'wait' : 'pointer',
                    }}
                  >
                    {loadingEchoes ? '↻ Fetching...' : '↻ Refresh Echoes'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      flushEchoPool();
                      const pass = sessionStorage.getItem('th3vault_admin_pass') || '';
                      try {
                        await supabase.functions.invoke('vault-engine', {
                          body: { action: 'flushEchoPool', payload: { passphrase: pass } },
                        });
                      } catch (err) {
                        console.warn('[AdminPage] flushEchoPool via vault-engine failed, trying direct:', err);
                        try {
                          await supabase.from('echo_pool').delete().neq('id', '00000000-0000-0000-0000-000000000000');
                        } catch {}
                      }
                      refreshEchoes();
                      setConfig(c => ({ ...c }));
                    }}
                    style={{
                      padding: '6px 14px',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '9px', fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                      background: 'rgba(255,56,0,0.1)',
                      border: '1px solid rgba(255,56,0,0.3)',
                      color: '#ff3800',
                      cursor: 'pointer',
                    }}
                  >
                    🗑 Flush Pool
                  </button>
                </div>
              </div>

              {(() => {
                const stats = liveEchoStats.total > 0 ? liveEchoStats : getEchoPoolStats();
                return (
                  <div>
                    <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', opacity: 0.4, textTransform: 'uppercase', marginBottom: '4px' }}>Total Echoes</div>
                        <div style={{ fontFamily: '"Impact", sans-serif', fontSize: '32px', color: '#00d4aa' }}>{stats.total}</div>
                      </div>

                      <div style={{ flex: 1, minWidth: '120px' }}>
                        <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', opacity: 0.4, textTransform: 'uppercase', marginBottom: '8px' }}>By Rarity</div>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {RARITIES.map(r => (
                            <div key={r} style={{
                              padding: '4px 8px',
                              border: `1px solid ${RARITY_COLORS[r]}30`,
                              background: `${RARITY_COLORS[r]}08`,
                            }}>
                              <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', color: RARITY_COLORS[r], fontWeight: 700 }}>
                                {r.slice(0, 3).toUpperCase()}: {stats.byRarity[r] || 0}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div style={{ minWidth: '80px' }}>
                        <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', opacity: 0.4, textTransform: 'uppercase', marginBottom: '8px' }}>By Generation</div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {Object.entries(stats.byGeneration).sort(([a], [b]) => Number(a) - Number(b)).map(([gen, count]) => (
                            <div key={gen} style={{
                              padding: '4px 8px',
                              border: '1px solid rgba(0,212,170,0.2)',
                              fontFamily: '"JetBrains Mono", monospace',
                              fontSize: '9px',
                              color: '#00d4aa',
                            }}>
                              G{gen}: {count as number}
                            </div>
                          ))}
                          {Object.keys(stats.byGeneration).length === 0 && (
                            <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.3 }}>Empty pool</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Echo Cards in Rotation Table */}
                    <div style={{ marginTop: '20px', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '16px' }}>
                      <div style={{
                        fontFamily: '"JetBrains Mono", monospace',
                        fontSize: '9px',
                        textTransform: 'uppercase',
                        letterSpacing: '0.1em',
                        color: '#00d4aa',
                        marginBottom: '10px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}>
                        <span>CARDS CURRENTLY IN ROTATION ({liveEchoPool.length})</span>
                        <span style={{ opacity: 0.5, fontSize: '8px' }}>PULLED RANDOMLY VIA PACK ECHO ROLLS</span>
                      </div>

                      {loadingEchoes ? (
                        <div style={{ padding: '16px', textAlign: 'center', fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.6 }}>
                          Fetching live echo rotation from Supabase...
                        </div>
                      ) : liveEchoPool.length === 0 ? (
                        <div style={{ padding: '16px', textAlign: 'center', fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.4, border: '1px dashed rgba(255,255,255,0.1)' }}>
                          No echo cards currently in rotation. Burn cards in The Forge to fracture them into echoes!
                        </div>
                      ) : (
                        <div style={{ maxHeight: '260px', overflowY: 'auto', border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(0,0,0,0.2)' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: '"JetBrains Mono", monospace', fontSize: '9px' }}>
                            <thead>
                              <tr style={{ background: 'rgba(255,255,255,0.03)', textAlign: 'left', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                                <th style={{ padding: '8px' }}>DAY</th>
                                <th style={{ padding: '8px' }}>TITLE</th>
                                <th style={{ padding: '8px' }}>ORIGIN</th>
                                <th style={{ padding: '8px' }}>ECHO RARITY</th>
                                <th style={{ padding: '8px' }}>GEN</th>
                                <th style={{ padding: '8px' }}>CREATED</th>
                              </tr>
                            </thead>
                            <tbody>
                              {liveEchoPool.slice(0, 50).map((card) => (
                                <tr key={card.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                                  <td style={{ padding: '6px 8px', color: '#00d4aa' }}>#{card.sourceDay}</td>
                                  <td style={{ padding: '6px 8px', fontWeight: 700, color: '#fff' }}>{card.sourceTitle}</td>
                                  <td style={{ padding: '6px 8px', color: RARITY_COLORS[card.sourceRarity] || '#fff' }}>
                                    {card.sourceRarity.toUpperCase()}
                                  </td>
                                  <td style={{ padding: '6px 8px', color: RARITY_COLORS[card.echoRarity] || '#00d4aa', fontWeight: 700 }}>
                                    {card.echoRarity.toUpperCase()}
                                  </td>
                                  <td style={{ padding: '6px 8px' }}>
                                    <span style={{ padding: '2px 6px', background: 'rgba(0,212,170,0.15)', color: '#00d4aa', borderRadius: '2px', fontWeight: 700 }}>
                                      G{card.generation}
                                    </span>
                                  </td>
                                  <td style={{ padding: '6px 8px', opacity: 0.5 }}>
                                    {new Date(card.createdAt).toLocaleDateString()}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Degradation Preview */}
            <div style={{ marginTop: '24px' }}>
              <div style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '9px',
                textTransform: 'uppercase',
                letterSpacing: '0.1em',
                opacity: 0.5,
                marginBottom: '12px',
              }}>
                Rarity Degradation Chain
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {RARITIES.slice().reverse().map(r => {
                  const chain = [r];
                  let current = r;
                  for (let g = 0; g < config.echoSystem.maxGeneration; g++) {
                    const idx = RARITIES.indexOf(current);
                    current = RARITIES[Math.max(0, idx - 1)];
                    chain.push(current);
                  }
                  return (
                    <div key={r} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {chain.map((step, i) => (
                        <span key={i} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          {i > 0 && <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.3 }}>→</span>}
                          <span style={{
                            fontFamily: '"JetBrains Mono", monospace',
                            fontSize: '9px',
                            fontWeight: 700,
                            color: RARITY_COLORS[step],
                            padding: '2px 6px',
                            border: `1px solid ${RARITY_COLORS[step]}30`,
                            background: `${RARITY_COLORS[step]}08`,
                            opacity: i === 0 ? 1 : 0.7 - (i * 0.15),
                          }}>
                            {i === 0 ? step.toUpperCase() : `G${i}`}
                          </span>
                        </span>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===== SECTION: CONFIG ===== */}
      {activeSection === 'config' && (
        <div className="admin-panel" style={{ '--panel-accent': '#c44dff' } as React.CSSProperties}>
          <div className="admin-panel-header">
            <h2>Config Management</h2>
          </div>
          <div className="admin-panel-body">
            <div className="config-actions" style={{ marginBottom: '20px' }}>
              <button aria-label="Action button" className="config-btn primary" onClick={handleSave}>
                💾 Save Config
              </button>
              <button aria-label="Action button" className="config-btn" onClick={handleExport}>
                📤 Export JSON
              </button>
              <button aria-label="Action button" className="config-btn" onClick={() => setShowImport(!showImport)}>
                📥 Import JSON
              </button>
              <button aria-label="Action button" className="config-btn danger" onClick={handleReset}>
                🔄 Reset Defaults
              </button>
              <button aria-label="Action button" 
                className="config-btn danger" 
                onClick={() => {
                  if (confirm('Are you sure you want to completely wipe all player collection data, tokens, and progress?')) {
                    // wipeAllPlayerData();
                  }
                }}
                style={{ marginLeft: 'auto' }}
              >
                🗑 Wipe All Player Data
              </button>
            </div>

            {showImport && (
              <div style={{ marginBottom: '20px' }}>
                <textarea
                  className="admin-textarea"
                  value={importJson}
                  onChange={(e) => setImportJson(e.target.value)}
                  placeholder="Paste config JSON here..."
                />
                <button
                  className="config-btn primary"
                  onClick={handleImport}
                  style={{ marginTop: '8px' }}
                  disabled={!importJson}
                >
                  Apply Import
                </button>
              </div>
            )}

            {/* History */}
            <div>
              <div style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '16px',
                textTransform: 'uppercase',
                marginBottom: '12px',
              }}>
                Change History
              </div>
              {history.length === 0 ? (
                <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', opacity: 0.4 }}>
                  No history recorded yet
                </div>
              ) : (
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Version</th>
                      <th>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...history].reverse().map((h, i) => (
                      <tr key={i}>
                        <td style={{ fontWeight: 700 }}>v{h.version}</td>
                        <td>{new Date(h.timestamp).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Current Config Preview */}
            <div style={{ marginTop: '20px' }}>
              <div style={{
                fontFamily: '"Impact", "Arial Black", sans-serif',
                fontSize: '16px',
                textTransform: 'uppercase',
                marginBottom: '12px',
              }}>
                Live Config Preview
              </div>
              <pre className="admin-textarea" style={{ minHeight: '300px', overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                {JSON.stringify(config, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* ===== SECTION: ANALYTICS & USERS ===== */}
      {activeSection === 'analytics' && (
        <div className="admin-panel" style={{ '--panel-accent': '#00ffff' } as React.CSSProperties}>
          <div className="admin-panel-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <BarChart3 size={20} style={{ color: '#00ffff' }} />
              <h2>Analytics & Users</h2>
            </div>
            <button
              onClick={loadAnalyticsData}
              disabled={loadingAnalytics}
              className="config-btn"
              style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}
            >
              <RefreshCw size={12} className={loadingAnalytics ? 'animate-spin' : ''} />
              {loadingAnalytics ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          <div className="admin-panel-body">
            {/* KPI Cards (Uncapped & Card Distribution Metrics) */}
            <div className="admin-grid-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px', marginBottom: '24px' }}>
              <div className="stat-readout" style={{ '--stat-color': '#00ffff' } as React.CSSProperties}>
                <div className="stat-value">{summaryStats.totalUsers.toLocaleString()}</div>
                <div className="stat-label">Total Users (Uncapped)</div>
                <div style={{ fontSize: '9px', opacity: 0.5, fontFamily: 'monospace', marginTop: '4px' }}>
                  {summaryStats.members.toLocaleString()} members · {summaryStats.guests.toLocaleString()} guests · {summaryStats.crawlers.toLocaleString()} crawlers left out
                </div>
              </div>
              <div className="stat-readout" style={{ '--stat-color': '#00d4aa' } as React.CSSProperties}>
                <div className="stat-value">{summaryStats.usersWithCards.toLocaleString()}</div>
                <div className="stat-label">With Cards (≥ 1)</div>
                <div style={{ fontSize: '9px', opacity: 0.8, color: '#00d4aa', fontFamily: 'monospace', marginTop: '4px' }}>
                  {summaryStats.totalUsers > 0 ? ((summaryStats.usersWithCards / summaryStats.totalUsers) * 100).toFixed(1) : 0}% Active Decks
                </div>
              </div>
              <div className="stat-readout" style={{ '--stat-color': '#ff8800' } as React.CSSProperties}>
                <div className="stat-value">{summaryStats.usersWithoutCards.toLocaleString()}</div>
                <div className="stat-label">No Cards (0)</div>
                <div style={{ fontSize: '9px', opacity: 0.8, color: '#ff8800', fontFamily: 'monospace', marginTop: '4px' }}>
                  {summaryStats.totalUsers > 0 ? ((summaryStats.usersWithoutCards / summaryStats.totalUsers) * 100).toFixed(1) : 0}% Empty Vault
                </div>
              </div>
              <div className="stat-readout" style={{ '--stat-color': '#c44dff' } as React.CSSProperties}>
                <div className="stat-value">{summaryStats.totalCards.toLocaleString()}</div>
                <div className="stat-label">Cards Collected</div>
                <div style={{ fontSize: '9px', opacity: 0.5, fontFamily: 'monospace', marginTop: '4px' }}>Global Inventory</div>
              </div>
              <div className="stat-readout" style={{ '--stat-color': '#ffb800' } as React.CSSProperties}>
                <div className="stat-value">{summaryStats.totalTokens.toLocaleString()}</div>
                <div className="stat-label">V⚡ in Circulation</div>
                <div style={{ fontSize: '9px', opacity: 0.5, fontFamily: 'monospace', marginTop: '4px' }}>Global Token Supply</div>
              </div>
              <div className="stat-readout" style={{ '--stat-color': '#ff3800' } as React.CSSProperties}>
                <div className="stat-value">{summaryStats.totalBurns.toLocaleString()}</div>
                <div className="stat-label">Total Burns</div>
                <div style={{ fontSize: '9px', opacity: 0.5, fontFamily: 'monospace', marginTop: '4px' }}>Recycled Cards</div>
              </div>
            </div>

            {/* Split Grid: Users Left, Events Right */}
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px' }} className="admin-grid-layout">
              {/* Users Directory */}
              <div style={{ border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(0,0,0,0.2)', padding: '16px' }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '16px',
                  flexWrap: 'wrap',
                  gap: '8px'
                }}>
                  <div style={{
                    fontFamily: '"Impact", "Arial Black", sans-serif',
                    fontSize: '18px',
                    textTransform: 'uppercase',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}>
                    <Users size={16} />
                    <span>Users Directory</span>
                    <span style={{ fontSize: '11px', fontFamily: 'monospace', opacity: 0.5, fontWeight: 'normal' }}>
                      ({filteredUsersList.length} of {summaryStats.totalUsers})
                    </span>
                  </div>

                  {/* Filter Pills: All / With Cards / No Cards */}
                  <div style={{ display: 'flex', gap: '4px', background: 'rgba(255,255,255,0.04)', padding: '2px', border: '1px solid rgba(255,255,255,0.08)' }}>
                    <button
                      type="button"
                      onClick={() => setUserCardFilter('all')}
                      style={{
                        padding: '3px 8px',
                        fontSize: '9px',
                        fontFamily: 'monospace',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        background: userCardFilter === 'all' ? 'rgba(0,255,255,0.2)' : 'transparent',
                        border: userCardFilter === 'all' ? '1px solid #00ffff' : '1px solid transparent',
                        color: userCardFilter === 'all' ? '#00ffff' : 'rgba(255,255,255,0.6)',
                        cursor: 'pointer',
                      }}
                    >
                      ALL ({summaryStats.totalUsers})
                    </button>
                    <button
                      type="button"
                      onClick={() => setUserCardFilter('with_cards')}
                      style={{
                        padding: '3px 8px',
                        fontSize: '9px',
                        fontFamily: 'monospace',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        background: userCardFilter === 'with_cards' ? 'rgba(0,212,170,0.2)' : 'transparent',
                        border: userCardFilter === 'with_cards' ? '1px solid #00d4aa' : '1px solid transparent',
                        color: userCardFilter === 'with_cards' ? '#00d4aa' : 'rgba(255,255,255,0.6)',
                        cursor: 'pointer',
                      }}
                    >
                      ≥1 CARDS ({summaryStats.usersWithCards})
                    </button>
                    <button
                      type="button"
                      onClick={() => setUserCardFilter('no_cards')}
                      style={{
                        padding: '3px 8px',
                        fontSize: '9px',
                        fontFamily: 'monospace',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        background: userCardFilter === 'no_cards' ? 'rgba(255,136,0,0.2)' : 'transparent',
                        border: userCardFilter === 'no_cards' ? '1px solid #ff8800' : '1px solid transparent',
                        color: userCardFilter === 'no_cards' ? '#ff8800' : 'rgba(255,255,255,0.6)',
                        cursor: 'pointer',
                      }}
                    >
                      0 CARDS ({summaryStats.usersWithoutCards})
                    </button>
                  </div>
                </div>

                <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Wallet / Display Name</th>
                        <th style={{ textAlign: 'center' }}>Cards</th>
                        <th style={{ textAlign: 'right' }}>Tokens</th>
                        <th style={{ textAlign: 'right' }}>Pulls</th>
                        <th style={{ textAlign: 'right' }}>Streak</th>
                        <th>Created At</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredUsersList.length === 0 ? (
                        <tr>
                          <td colSpan={7} style={{ textAlign: 'center', opacity: 0.4, padding: '20px' }}>
                            {userCardFilter === 'with_cards' ? 'No users with cards found' :
                             userCardFilter === 'no_cards' ? 'No users without cards found' :
                             'No users registered'}
                          </td>
                        </tr>
                      ) : (
                        filteredUsersList.map((user) => {
                          const display = user.display_name || (user.wallet_address ? `${user.wallet_address.slice(0, 6)}...${user.wallet_address.slice(-4)}` : `User_${user.id.slice(0, 4)}`);
                          const hasCards = cardOwnerIds.has(user.id);
                          return (
                            <tr key={user.id} style={{ background: selectedUser === user.id ? 'rgba(0,255,255,0.05)' : 'transparent' }}>
                              <td style={{ fontWeight: 700 }} title={user.wallet_address || user.id}>
                                {display}{user.kind === 'guest' && <span style={{ opacity: 0.5, fontWeight: 400 }}> (guest)</span>}
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                {hasCards ? (
                                  <span style={{
                                    fontSize: '8px',
                                    fontFamily: 'monospace',
                                    fontWeight: 700,
                                    padding: '2px 5px',
                                    background: 'rgba(0,212,170,0.15)',
                                    color: '#00d4aa',
                                    border: '1px solid rgba(0,212,170,0.3)',
                                  }}>
                                    ≥1 CARDS
                                  </span>
                                ) : (
                                  <span style={{
                                    fontSize: '8px',
                                    fontFamily: 'monospace',
                                    fontWeight: 700,
                                    padding: '2px 5px',
                                    background: 'rgba(255,136,0,0.1)',
                                    color: '#ff8800',
                                    border: '1px solid rgba(255,136,0,0.25)',
                                  }}>
                                    0 CARDS
                                  </span>
                                )}
                              </td>
                              <td style={{ textAlign: 'right', color: '#ffb800', fontWeight: 'bold' }}>{user.tokens || 0}</td>
                              <td style={{ textAlign: 'right' }}>{user.total_pulls || 0}</td>
                              <td style={{ textAlign: 'right', color: '#39ff14' }}>{user.streak_count || 0}d</td>
                              <td style={{ opacity: 0.6 }}>{new Date(user.created_at).toLocaleDateString()}</td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  className="config-btn"
                                  onClick={() => setSelectedUser(selectedUser === user.id ? 'all' : user.id)}
                                  style={{
                                    padding: '2px 8px',
                                    fontSize: '8px',
                                    border: selectedUser === user.id ? '1px solid #00ffff' : '1px solid rgba(255,255,255,0.15)',
                                    color: selectedUser === user.id ? '#00ffff' : 'inherit'
                                  }}
                                >
                                  {selectedUser === user.id ? 'Selected' : 'Filter'}
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Telemetry Events Feed */}
              <div style={{ border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(0,0,0,0.2)', padding: '16px' }}>
                <div style={{
                  fontFamily: '"Impact", "Arial Black", sans-serif',
                  fontSize: '18px',
                  textTransform: 'uppercase',
                  marginBottom: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <BarChart3 size={16} />
                    <span>Live Telemetry logs</span>
                  </div>
                  <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.4 }}>
                    showing {filteredEvents.length} events
                  </span>
                </div>

                {/* Dropdowns Filter Bar */}
                <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
                  {/* Event Type Filter */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1, minWidth: '120px' }}>
                    <label style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', opacity: 0.5, textTransform: 'uppercase' }}>Event Type</label>
                    <select
                      className="admin-input"
                      value={selectedEventType}
                      onChange={(e) => setSelectedEventType(e.target.value)}
                      style={{ width: '100%', textAlign: 'left', background: '#0a0a0a', border: '1px solid rgba(255,255,255,0.1)' }}
                    >
                      <option value="all">All Events</option>
                      <option value="game_end">game_end (Song Clears)</option>
                      <option value="card_burn">card_burn (Burns)</option>
                      <option value="pack_purchase">pack_purchase (Packs)</option>
                      <option value="daily_claim">daily_claim (Daily Drop)</option>
                      <option value="targeted_pull">targeted_pull (Targeted)</option>
                      <option value="rarity_upgrade">rarity_upgrade (Upgrades)</option>
                      <option value="duplicate_fusion">duplicate_fusion (Fusions)</option>
                      <option value="nft_mint">nft_mint (Mints)</option>
                      <option value="bonus_code_redeem">bonus_code_redeem (Promo Codes)</option>
                    </select>
                  </div>

                  {/* User Filter Dropdown */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1.2, minWidth: '160px' }}>
                    <label style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', opacity: 0.5, textTransform: 'uppercase' }}>Filter User</label>
                    <select
                      className="admin-input"
                      value={selectedUser}
                      onChange={(e) => setSelectedUser(e.target.value)}
                      style={{ width: '100%', textAlign: 'left', background: '#0a0a0a', border: '1px solid rgba(255,255,255,0.1)' }}
                    >
                      <option value="all">All Users</option>
                      {usersList.map((user) => {
                        const label = user.display_name || (user.wallet_address ? `${user.wallet_address.slice(0, 10)}...${user.wallet_address.slice(-6)}` : `User_${user.id.slice(0, 8)}`);
                        return (
                          <option key={user.id} value={user.id}>
                            {label}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>

                {/* Events Feed Table */}
                <div style={{ maxHeight: '438px', overflowY: 'auto' }}>
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>User</th>
                        <th>Event</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredEvents.length === 0 ? (
                        <tr>
                          <td colSpan={4} style={{ textAlign: 'center', opacity: 0.4, padding: '20px' }}>No events match filters</td>
                        </tr>
                      ) : (
                        filteredEvents.map((evt) => {
                          const matchedUser = usersList.find(u => u.id === evt.user_id);
                          const userLabel = matchedUser 
                            ? (matchedUser.display_name || (matchedUser.wallet_address ? `${matchedUser.wallet_address.slice(0, 5)}...${matchedUser.wallet_address.slice(-3)}` : `User_${evt.user_id.slice(0, 3)}`))
                            : 'Guest';
                          
                          // Style colors for events
                          const badgeColor = 
                            evt.event_type === 'game_end' ? '#00ffff' :
                            evt.event_type === 'card_burn' ? '#ff7700' :
                            evt.event_type === 'pack_purchase' ? '#ff007f' :
                            evt.event_type === 'nft_mint' ? '#3b82f6' :
                            evt.event_type === 'daily_claim' ? '#39ff14' : '#ffd700';

                          return (
                            <tr key={evt.id}>
                              <td style={{ whiteSpace: 'nowrap', opacity: 0.6 }}>{new Date(evt.created_at).toLocaleTimeString()}</td>
                              <td style={{ fontWeight: 'bold' }}>{userLabel}</td>
                              <td>
                                <span style={{
                                  fontSize: '8px', padding: '1px 4px', border: `1px solid ${badgeColor}`, color: badgeColor,
                                  fontWeight: 'bold', textTransform: 'uppercase', background: `${badgeColor}10`
                                }}>
                                  {evt.event_type}
                                </span>
                              </td>
                              <td style={{ opacity: 0.85, wordBreak: 'break-all', fontSize: '10px' }}>
                                {formatEventDetails(evt.event_type, evt.payload)}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===== SECTION: BROADCAST STATION ===== */}
      {activeSection === 'broadcast' && (
        <div className="admin-panel" style={{ '--panel-accent': '#00e5ff' } as React.CSSProperties}>
          <div className="admin-panel-header">
            <div>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Megaphone size={20} color="#00e5ff" />
                Global Broadcast Station // System Transmissions
              </h2>
              <p style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '11px',
                color: 'var(--color-text-muted)',
                marginTop: '4px',
              }}>
                Push instant announcements, daily drop notices, live alerts, and reward transmissions to all players.
              </p>
            </div>
            <button
              onClick={loadBroadcastList}
              className="config-btn"
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <RefreshCw size={12} className={loadingBroadcastList ? 'spin' : ''} />
              Refresh Transmissions
            </button>
          </div>

          {/* Quick Presets */}
          <div style={{ marginBottom: '20px' }}>
            <div style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '10px',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.1em',
              color: 'rgba(255,255,255,0.6)',
              marginBottom: '8px',
            }}>
              QUICK TRANSMISSION PRESETS
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="config-btn"
                onClick={() => {
                  setBroadcastTitle('⚡ DAY DROP IS LIVE');
                  setBroadcastMessage('A new rhythm track has dropped in the vault. Achieve Gold or Platinum accuracy to unlock collectible card drops.');
                  setBroadcastCategory('drop');
                  setBroadcastPriority('high');
                  setBroadcastActionUrl('/daily');
                  setBroadcastActionLabel('PLAY DAILY DROP');
                  setBroadcastExpiresHours(24);
                }}
              >
                🔥 Daily Drop Live
              </button>

              <button
                type="button"
                className="config-btn"
                onClick={() => {
                  setBroadcastTitle('🔥 DOUBLE SHARDS WEEKEND');
                  setBroadcastMessage('Double fragment and shard drop rates are now active across all stage difficulties. Forge duplicate cards in the Codex.');
                  setBroadcastCategory('event');
                  setBroadcastPriority('high');
                  setBroadcastActionUrl('/arcade');
                  setBroadcastActionLabel('PLAY NOW');
                  setBroadcastExpiresHours(48);
                }}
              >
                ⚡ Double Shards
              </button>

              <button
                type="button"
                className="config-btn"
                onClick={() => {
                  setBroadcastTitle('⚠️ SCHEDULED SYSTEM UPDATE');
                  setBroadcastMessage('PIM vault servers are undergoing routine performance optimization. High scores and collections remain 100% safe.');
                  setBroadcastCategory('maintenance');
                  setBroadcastPriority('urgent');
                  setBroadcastActionUrl('');
                  setBroadcastActionLabel('');
                  setBroadcastExpiresHours(4);
                }}
              >
                ⚠️ Maintenance Alert
              </button>

              <button
                type="button"
                className="config-btn"
                onClick={() => {
                  setBroadcastTitle('🎁 PUBLIC GEN 0 STARTER REWARD');
                  setBroadcastMessage('Welcome to Public Gen 0! Claim your promotional welcome bonus to start ripping packs in the shop.');
                  setBroadcastCategory('reward');
                  setBroadcastPriority('normal');
                  setBroadcastActionUrl('/vault/claim');
                  setBroadcastActionLabel('CLAIM REWARD');
                  setBroadcastExpiresHours(168);
                }}
              >
                🎁 Welcome Reward
              </button>
            </div>
          </div>

          {/* Composer & Live Preview Grid */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: '24px',
            marginBottom: '28px',
          }}>
            {/* COMPOSER FORM */}
            <form onSubmit={handleSendBroadcast} style={{
              background: 'rgba(255, 255, 255, 0.02)',
              border: '1px solid rgba(0, 229, 255, 0.25)',
              padding: '20px',
              borderRadius: '2px',
            }}>
              <div style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '12px',
                fontWeight: 700,
                color: '#00e5ff',
                marginBottom: '16px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}>
                <Radio size={14} />
                COMPOSE TRANSMISSION
              </div>

              {/* Title */}
              <div style={{ marginBottom: '12px' }}>
                <label style={{
                  display: 'block',
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '9px',
                  textTransform: 'uppercase',
                  color: 'rgba(255,255,255,0.6)',
                  marginBottom: '4px',
                }}>
                  Transmission Title *
                </label>
                <input
                  type="text"
                  value={broadcastTitle}
                  onChange={(e) => setBroadcastTitle(e.target.value)}
                  required
                  placeholder="e.g. ⚡ DAY 223 DROP IS LIVE"
                  style={{
                    width: '100%',
                    background: '#08080c',
                    border: '1px solid rgba(255,255,255,0.15)',
                    padding: '8px 12px',
                    color: '#fff',
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '11px',
                    borderRadius: '2px',
                  }}
                />
              </div>

              {/* Category & Priority Row */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                <div>
                  <label style={{
                    display: 'block',
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '9px',
                    textTransform: 'uppercase',
                    color: 'rgba(255,255,255,0.6)',
                    marginBottom: '4px',
                  }}>
                    Category
                  </label>
                  <select
                    value={broadcastCategory}
                    onChange={(e) => setBroadcastCategory(e.target.value as AnnouncementCategory)}
                    style={{
                      width: '100%',
                      background: '#08080c',
                      border: '1px solid rgba(255,255,255,0.15)',
                      padding: '8px 10px',
                      color: '#00e5ff',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '11px',
                      borderRadius: '2px',
                    }}
                  >
                    <option value="drop">🔥 Daily Drop</option>
                    <option value="event">⚡ Live Event</option>
                    <option value="reward">🎁 Reward Drop</option>
                    <option value="maintenance">⚠️ Maintenance</option>
                    <option value="update">✨ System Update</option>
                    <option value="general">📢 General Announcement</option>
                  </select>
                </div>

                <div>
                  <label style={{
                    display: 'block',
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '9px',
                    textTransform: 'uppercase',
                    color: 'rgba(255,255,255,0.6)',
                    marginBottom: '4px',
                  }}>
                    Priority
                  </label>
                  <select
                    value={broadcastPriority}
                    onChange={(e) => setBroadcastPriority(e.target.value as AnnouncementPriority)}
                    style={{
                      width: '100%',
                      background: '#08080c',
                      border: '1px solid rgba(255,255,255,0.15)',
                      padding: '8px 10px',
                      color: broadcastPriority === 'urgent' ? '#ff3800' : broadcastPriority === 'high' ? '#ffb800' : '#00e5ff',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '11px',
                      borderRadius: '2px',
                    }}
                  >
                    <option value="normal">Standard (Normal)</option>
                    <option value="high">Priority (Glow Ribbon)</option>
                    <option value="urgent">Urgent (Top Alert Banner)</option>
                    <option value="low">Info / Low</option>
                  </select>
                </div>
              </div>

              {/* Message */}
              <div style={{ marginBottom: '12px' }}>
                <label style={{
                  display: 'block',
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '9px',
                  textTransform: 'uppercase',
                  color: 'rgba(255,255,255,0.6)',
                  marginBottom: '4px',
                }}>
                  Message Content *
                </label>
                <textarea
                  value={broadcastMessage}
                  onChange={(e) => setBroadcastMessage(e.target.value)}
                  rows={4}
                  required
                  placeholder="Enter message details for all players..."
                  style={{
                    width: '100%',
                    background: '#08080c',
                    border: '1px solid rgba(255,255,255,0.15)',
                    padding: '8px 12px',
                    color: '#fff',
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '11px',
                    lineHeight: '1.5',
                    borderRadius: '2px',
                    resize: 'vertical',
                  }}
                />
              </div>

              {/* Action Link & Action Label Row */}
              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '12px', marginBottom: '12px' }}>
                <div>
                  <label style={{
                    display: 'block',
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '9px',
                    textTransform: 'uppercase',
                    color: 'rgba(255,255,255,0.6)',
                    marginBottom: '4px',
                  }}>
                    Deep Link URL (Optional)
                  </label>
                  <input
                    type="text"
                    value={broadcastActionUrl}
                    onChange={(e) => setBroadcastActionUrl(e.target.value)}
                    placeholder="e.g. /daily or /vault/claim"
                    style={{
                      width: '100%',
                      background: '#08080c',
                      border: '1px solid rgba(255,255,255,0.15)',
                      padding: '8px 12px',
                      color: '#fff',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '11px',
                      borderRadius: '2px',
                    }}
                  />
                </div>

                <div>
                  <label style={{
                    display: 'block',
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '9px',
                    textTransform: 'uppercase',
                    color: 'rgba(255,255,255,0.6)',
                    marginBottom: '4px',
                  }}>
                    Button Label
                  </label>
                  <input
                    type="text"
                    value={broadcastActionLabel}
                    onChange={(e) => setBroadcastActionLabel(e.target.value)}
                    placeholder="e.g. PLAY NOW"
                    style={{
                      width: '100%',
                      background: '#08080c',
                      border: '1px solid rgba(255,255,255,0.15)',
                      padding: '8px 12px',
                      color: '#fff',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '11px',
                      borderRadius: '2px',
                    }}
                  />
                </div>
              </div>

              {/* Expiry Hours */}
              <div style={{ marginBottom: '18px' }}>
                <label style={{
                  display: 'block',
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '9px',
                  textTransform: 'uppercase',
                  color: 'rgba(255,255,255,0.6)',
                  marginBottom: '4px',
                }}>
                  Auto-Expiry (Hours from now)
                </label>
                <select
                  value={broadcastExpiresHours ?? 0}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setBroadcastExpiresHours(v === 0 ? null : v);
                  }}
                  style={{
                    width: '100%',
                    background: '#08080c',
                    border: '1px solid rgba(255,255,255,0.15)',
                    padding: '8px 10px',
                    color: '#fff',
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '11px',
                    borderRadius: '2px',
                  }}
                >
                  <option value={4}>4 Hours (Flash Alert)</option>
                  <option value={24}>24 Hours (Daily Drop)</option>
                  <option value={48}>48 Hours (Weekend Event)</option>
                  <option value={168}>7 Days (Weekly Notice)</option>
                  <option value={0}>Never (Permanent until dismissed)</option>
                </select>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={broadcastSending}
                className="config-btn primary"
                style={{
                  width: '100%',
                  padding: '12px',
                  fontSize: '11px',
                  fontWeight: 800,
                  letterSpacing: '0.12em',
                  background: '#00e5ff',
                  borderColor: '#00e5ff',
                  color: '#000',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  clipPath: 'polygon(8px 0%, 100% 0%, calc(100% - 8px) 100%, 0% 100%)',
                }}
              >
                <Send size={14} />
                {broadcastSending ? 'TRANSMITTING...' : 'BROADCAST TRANSMISSION TO ALL USERS'}
              </button>

              {broadcastFeedback && (
                <div style={{
                  marginTop: '12px',
                  padding: '10px 12px',
                  background: broadcastFeedback.success ? 'rgba(0, 212, 170, 0.15)' : 'rgba(255, 56, 0, 0.15)',
                  border: `1px solid ${broadcastFeedback.success ? '#00d4aa' : '#ff3800'}`,
                  color: broadcastFeedback.success ? '#00d4aa' : '#ff3800',
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '11px',
                  borderRadius: '2px',
                }}>
                  {broadcastFeedback.success ? '✓' : '✗'} {broadcastFeedback.message}
                </div>
              )}
            </form>

            {/* LIVE PREVIEW CARD */}
            <div style={{
              background: 'rgba(0, 0, 0, 0.4)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              padding: '20px',
              borderRadius: '2px',
              display: 'flex',
              flexDirection: 'column',
            }}>
              <div style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '11px',
                fontWeight: 700,
                color: 'rgba(255,255,255,0.6)',
                marginBottom: '16px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}>
                <Eye size={13} />
                LIVE TRANSMISSION PREVIEW (INBOX RENDER)
              </div>

              <div style={{
                background: 'rgba(255, 20, 147, 0.04)',
                border: '1px solid rgba(255, 20, 147, 0.35)',
                borderLeft: '4px solid #00e5ff',
                padding: '16px 18px',
                borderRadius: '2px',
                marginTop: 'auto',
                marginBottom: 'auto',
              }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '9px',
                      fontWeight: 700,
                      color: '#00e5ff',
                      background: 'rgba(0, 229, 255, 0.15)',
                      padding: '2px 6px',
                      borderRadius: '2px',
                      border: '1px solid rgba(0, 229, 255, 0.35)',
                    }}>
                      {broadcastCategory.toUpperCase()}
                    </span>
                    <span style={{
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '9px',
                      fontWeight: 800,
                      color: broadcastPriority === 'urgent' ? '#ff3800' : broadcastPriority === 'high' ? '#ffb800' : '#00e5ff',
                      background: 'rgba(255, 255, 255, 0.06)',
                      padding: '2px 6px',
                      borderRadius: '2px',
                    }}>
                      {broadcastPriority.toUpperCase()}
                    </span>
                    <span style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      background: '#ff1493',
                      boxShadow: '0 0 6px #ff1493',
                      display: 'inline-block',
                    }} />
                  </div>
                  <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', color: 'rgba(255,255,255,0.4)' }}>
                    Just Now
                  </span>
                </div>

                <h3 style={{
                  fontFamily: '"Outfit", sans-serif',
                  fontSize: '15px',
                  fontWeight: 800,
                  color: '#fff',
                  margin: '0 0 6px 0',
                }}>
                  {broadcastTitle || 'Transmission Title'}
                </h3>

                <p style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '11px',
                  lineHeight: '1.6',
                  color: 'rgba(255, 255, 255, 0.85)',
                  margin: '0 0 14px 0',
                  whiteSpace: 'pre-line',
                }}>
                  {broadcastMessage || 'Transmission message content...'}
                </p>

                {broadcastActionUrl && (
                  <div style={{
                    borderTop: '1px solid rgba(255, 255, 255, 0.05)',
                    paddingTop: '10px',
                    display: 'flex',
                    justifyContent: 'flex-start',
                  }}>
                    <span style={{
                      background: '#ff1493',
                      color: '#000',
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '10px',
                      fontWeight: 800,
                      padding: '6px 14px',
                      clipPath: 'polygon(6px 0%, 100% 0%, calc(100% - 6px) 100%, 0% 100%)',
                    }}>
                      {broadcastActionLabel || 'OPEN'} ↗
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ACTIVE BROADCASTS TABLE */}
          <div>
            <div style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '12px',
              fontWeight: 700,
              color: '#00e5ff',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}>
              <span>TRANSMISSION DISPATCH LOG ({broadcastList.length})</span>
            </div>

            {loadingBroadcastList ? (
              <div style={{ padding: '24px', textAlign: 'center', fontFamily: '"JetBrains Mono", monospace', fontSize: '11px', color: 'rgba(255,255,255,0.4)' }}>
                Loading transmissions...
              </div>
            ) : broadcastList.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', fontFamily: '"JetBrains Mono", monospace', fontSize: '11px', color: 'rgba(255,255,255,0.4)', background: '#08080c', border: '1px solid rgba(255,255,255,0.06)' }}>
                No broadcast transmissions currently dispatched.
              </div>
            ) : (
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>STATUS</th>
                    <th>PRIORITY / CATEGORY</th>
                    <th>TITLE & MESSAGE</th>
                    <th>ACTION LINK</th>
                    <th>DISPATCHED</th>
                    <th>EXPIRES</th>
                    <th>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {broadcastList.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <span style={{
                          fontSize: '9px',
                          padding: '2px 6px',
                          fontWeight: 700,
                          borderRadius: '2px',
                          background: b.is_active ? 'rgba(0, 212, 170, 0.15)' : 'rgba(255, 56, 0, 0.15)',
                          color: b.is_active ? '#00d4aa' : '#ff3800',
                          border: `1px solid ${b.is_active ? '#00d4aa' : '#ff3800'}`,
                        }}>
                          {b.is_active ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span style={{ fontSize: '9px', color: '#00e5ff', fontWeight: 700 }}>
                            {b.category.toUpperCase()}
                          </span>
                          <span style={{ fontSize: '8px', color: b.priority === 'urgent' ? '#ff3800' : 'rgba(255,255,255,0.5)' }}>
                            {b.priority.toUpperCase()}
                          </span>
                        </div>
                      </td>
                      <td style={{ maxWidth: '280px' }}>
                        <div style={{ fontWeight: 700, color: '#fff', fontSize: '11px', marginBottom: '2px' }}>
                          {b.title}
                        </div>
                        <div style={{ fontSize: '10px', color: 'rgba(255,255,255,0.6)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {b.message}
                        </div>
                      </td>
                      <td>
                        {b.action_url ? (
                          <span style={{ fontSize: '9px', color: '#ff1493', fontFamily: '"JetBrains Mono", monospace' }}>
                            {b.action_url}
                          </span>
                        ) : (
                          <span style={{ opacity: 0.3, fontSize: '9px' }}>—</span>
                        )}
                      </td>
                      <td style={{ fontSize: '9px', whiteSpace: 'nowrap', opacity: 0.7 }}>
                        {new Date(b.created_at).toLocaleDateString()} {new Date(b.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td style={{ fontSize: '9px', whiteSpace: 'nowrap', opacity: 0.7 }}>
                        {b.expires_at ? new Date(b.expires_at).toLocaleDateString() : 'Never'}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => handleToggleBroadcastActive(b.id, b.is_active)}
                            className="config-btn"
                            style={{ padding: '4px 8px', fontSize: '9px' }}
                            title={b.is_active ? 'Deactivate Broadcast' : 'Activate Broadcast'}
                          >
                            {b.is_active ? <EyeOff size={10} /> : <Eye size={10} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBroadcast(b.id)}
                            className="config-btn"
                            style={{ padding: '4px 8px', fontSize: '9px', color: '#ff3800', borderColor: 'rgba(255,56,0,0.3)' }}
                            title="Delete Broadcast"
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ===== SECTION: STRIPE LIVE LEDGER ===== */}
      {activeSection === 'stripe' && (
        <div className="admin-panel" style={{ '--panel-accent': '#635bff' } as React.CSSProperties}>
          <div className="admin-panel-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <CreditCard size={20} color="#635bff" />
              <h2>Stripe Live Ledger & Fiat Revenue</h2>
            </div>
            <div style={{
              marginLeft: 'auto',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}>
              <span style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '9px',
                color: '#39FF14',
                background: 'rgba(57, 255, 20, 0.1)',
                border: '1px solid rgba(57, 255, 20, 0.3)',
                padding: '2px 8px',
                borderRadius: '2px',
                fontWeight: 700,
              }}>
                ● LIVE STRIPE READY
              </span>
              <button
                type="button"
                className="config-btn"
                onClick={loadStripeOrders}
                disabled={loadingStripeOrders}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '9px', padding: '4px 10px' }}
              >
                <RefreshCw size={11} className={loadingStripeOrders ? 'animate-spin' : ''} />
                {loadingStripeOrders ? 'Refreshing...' : 'Refresh Orders'}
              </button>
            </div>
          </div>

          {/* Revenue KPI Cards */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '12px',
            marginBottom: '24px',
          }}>
            <div style={{ background: '#0a0814', border: '1px solid rgba(99, 91, 255, 0.3)', padding: '16px', borderRadius: '2px' }}>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', textTransform: 'uppercase', color: 'rgba(255,255,255,0.5)', marginBottom: '4px' }}>
                GROSS FIAT REVENUE
              </div>
              <div style={{ fontFamily: '"Impact", "Arial Black", sans-serif', fontSize: '26px', color: '#635bff' }}>
                ${stripeStats.totalVolumeUsd} <span style={{ fontSize: '14px', fontFamily: '"JetBrains Mono", monospace' }}>USD</span>
              </div>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', color: 'rgba(255,255,255,0.4)', marginTop: '4px' }}>
                Total settled Stripe volume
              </div>
            </div>

            <div style={{ background: '#0a0814', border: '1px solid rgba(57, 255, 20, 0.2)', padding: '16px', borderRadius: '2px' }}>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', textTransform: 'uppercase', color: 'rgba(255,255,255,0.5)', marginBottom: '4px' }}>
                COMPLETED ORDERS
              </div>
              <div style={{ fontFamily: '"Impact", "Arial Black", sans-serif', fontSize: '26px', color: '#39FF14' }}>
                {stripeStats.completedCount}
              </div>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', color: 'rgba(255,255,255,0.4)', marginTop: '4px' }}>
                {stripeStats.pendingCount} pending / in-flight
              </div>
            </div>

            <div style={{ background: '#0a0814', border: '1px solid rgba(255, 20, 147, 0.2)', padding: '16px', borderRadius: '2px' }}>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', textTransform: 'uppercase', color: 'rgba(255,255,255,0.5)', marginBottom: '4px' }}>
                CARDS MINTED VIA STRIPE
              </div>
              <div style={{ fontFamily: '"Impact", "Arial Black", sans-serif', fontSize: '26px', color: '#ff1493' }}>
                {stripeStats.cardsMintedCount}
              </div>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '8px', color: 'rgba(255,255,255,0.4)', marginTop: '4px' }}>
                Digital collectibles delivered
              </div>
            </div>

            <div style={{ background: '#0a0814', border: '1px solid rgba(0, 229, 255, 0.2)', padding: '16px', borderRadius: '2px' }}>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', textTransform: 'uppercase', color: 'rgba(255,255,255,0.5)', marginBottom: '4px' }}>
                STRIPE API KEYS
              </div>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '11px', color: '#00e5ff', marginTop: '6px' }}>
                ✓ STRIPE_SECRET_KEY
              </div>
              <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '11px', color: '#00e5ff', marginTop: '2px' }}>
                ✓ STRIPE_PUBLISHABLE_KEY
              </div>
            </div>
          </div>

          {/* Quick Live Checkout Test Runner */}
          <div style={{
            background: 'rgba(99, 91, 255, 0.05)',
            border: '1px solid rgba(99, 91, 255, 0.25)',
            padding: '16px 20px',
            marginBottom: '24px',
            borderRadius: '2px',
          }}>
            <div style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '10px',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.1em',
              color: '#635bff',
              marginBottom: '6px',
            }}>
              🚀 LIVE STRIPE CHECKOUT TEST RUNNER
            </div>
            <p style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '10px',
              color: 'rgba(255,255,255,0.6)',
              marginBottom: '12px',
            }}>
              Launch live Stripe hosted checkouts directly from the admin dashboard to verify payment routing, webhook receipts, and instant card minting.
            </p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('foil', 'single')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <ExternalLink size={10} /> Foil Pack ($1.00)
              </button>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('elite', 'single')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <ExternalLink size={10} /> Elite Pack ($5.00)
              </button>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('bombshell', 'ten')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <ExternalLink size={10} /> Bombshell 10-Pack ($2.00)
              </button>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('completer', 'single')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <ExternalLink size={10} /> Set Completer ($2.00)
              </button>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('wax', 'single')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <ExternalLink size={10} /> Wax Pack ($1.00)
              </button>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('token_bundle', 'pouch')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', borderColor: '#ffb800', color: '#ffb800' }}
              >
                <ExternalLink size={10} /> Sparks Pouch ($0.99)
              </button>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('token_bundle', 'crate')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', borderColor: '#3b82f6', color: '#60a5fa' }}
              >
                <ExternalLink size={10} /> Cipher Crate ($4.99)
              </button>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('token_bundle', 'stash')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', borderColor: '#ffd700', color: '#fde047' }}
              >
                <ExternalLink size={10} /> Vault Stash ($9.99)
              </button>
              <button
                type="button"
                className="config-btn"
                onClick={() => handleTestCheckout('token_bundle', 'hoard')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', borderColor: '#a855f7', color: '#d8b4fe' }}
              >
                <ExternalLink size={10} /> Archon Hoard ($24.99)
              </button>
            </div>
          </div>

          {stripeFeedback && (
            <div style={{
              padding: '10px 14px',
              marginBottom: '16px',
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '11px',
              borderRadius: '2px',
              background: stripeFeedback.success ? 'rgba(57, 255, 20, 0.1)' : 'rgba(255, 56, 0, 0.1)',
              border: `1px solid ${stripeFeedback.success ? 'rgba(57, 255, 20, 0.4)' : 'rgba(255, 56, 0, 0.4)'}`,
              color: stripeFeedback.success ? '#39FF14' : '#ff3800',
            }}>
              {stripeFeedback.success ? '✓' : '⚠️'} {stripeFeedback.message}
            </div>
          )}

          {/* Orders Table */}
          <div style={{ overflowX: 'auto' }}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Created At</th>
                  <th>Session ID</th>
                  <th>User ID</th>
                  <th>Pack Tier</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Cards Minted</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {stripeOrders.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '32px', color: 'rgba(255,255,255,0.4)', fontFamily: '"JetBrains Mono", monospace' }}>
                      {loadingStripeOrders ? 'Loading Stripe orders from Supabase...' : 'No Stripe orders found in database yet. Launch a test checkout above!'}
                    </td>
                  </tr>
                ) : (
                  stripeOrders.map((order) => (
                    <tr key={order.id || order.stripe_session_id}>
                      <td style={{ fontSize: '9px', whiteSpace: 'nowrap', opacity: 0.7 }}>
                        {new Date(order.created_at).toLocaleDateString()} {new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', color: '#635bff' }}>
                        {order.stripe_session_id?.slice(0, 16)}...
                      </td>
                      <td style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '9px', opacity: 0.6 }}>
                        {order.user_id ? `${order.user_id.slice(0, 8)}...` : 'Guest'}
                      </td>
                      <td>
                        <span style={{
                          fontFamily: '"JetBrains Mono", monospace',
                          fontSize: '9px',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          color: '#fff',
                        }}>
                          {order.pack_category} / {order.pack_size}
                        </span>
                      </td>
                      <td style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '11px', fontWeight: 800, color: '#39FF14' }}>
                        ${((order.amount_cents || 0) / 100).toFixed(2)}
                      </td>
                      <td>
                        <span style={{
                          fontFamily: '"JetBrains Mono", monospace',
                          fontSize: '8px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          padding: '2px 6px',
                          borderRadius: '2px',
                          background: order.status === 'completed' ? 'rgba(57, 255, 20, 0.15)' : 'rgba(255, 184, 0, 0.15)',
                          color: order.status === 'completed' ? '#39FF14' : '#ffb800',
                          border: `1px solid ${order.status === 'completed' ? 'rgba(57, 255, 20, 0.4)' : 'rgba(255, 184, 0, 0.4)'}`,
                        }}>
                          {order.status}
                        </span>
                      </td>
                      <td style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px' }}>
                        {Array.isArray(order.cards_minted) ? (
                          <span style={{ color: '#ff1493', fontWeight: 700 }}>
                            {order.cards_minted.length} cards
                          </span>
                        ) : '—'}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="config-btn"
                          onClick={() => handleVerifyStripeSession(order.stripe_session_id)}
                          disabled={stripeVerifyingSession === order.stripe_session_id}
                          style={{ padding: '3px 8px', fontSize: '9px' }}
                          title="Re-verify Stripe payment and force mint"
                        >
                          {stripeVerifyingSession === order.stripe_session_id ? 'Verifying...' : 'Re-verify'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===== SECTION: DROP ANIMATIONS LAB ===== */}
      {activeSection === 'drop_animations' && (
        <AdminDropAnimationsSection />
      )}

      {/* ===== FLOATING SAVE BAR ===== */}
      <div className={`save-bar ${hasChanges ? 'visible' : ''}`}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div className="status-dot warning" />
          <span style={{
            fontFamily: '"JetBrains Mono", monospace',
            fontSize: '11px',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
          }}>
            Unsaved Changes
          </span>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button aria-label="Action button" className="config-btn" onClick={() => {
            setConfig(getAdminConfig());
            setHasChanges(false);
          }}>
            Discard
          </button>
          <button aria-label="Action button" className="config-btn primary" onClick={handleSave}>
            Save Config
          </button>
          <button
            className="config-btn"
            disabled={pushStatus === 'pushing'}
            onClick={async () => {
              setPushStatus('pushing');
              try {
                const { supabase } = await import('../services/supabaseClient');
                const passphrase = sessionStorage.getItem('th3vault_admin_pass') || prompt('Enter admin passphrase to push config:') || '';
                const { data, error } = await supabase.functions.invoke('vault-engine', {
                  body: { action: 'updateAdminConfig', payload: { config, passphrase } }
                });
                if (error || !data?.success) {
                  console.error('Push to server failed:', error?.message || data?.error);
                  setPushStatus('error');
                  setTimeout(() => setPushStatus('idle'), 3000);
                } else {
                  setPushStatus('success');
                  setTimeout(() => setPushStatus('idle'), 2000);
                }
              } catch (e) {
                console.error('Push to server error:', e);
                setPushStatus('error');
                setTimeout(() => setPushStatus('idle'), 3000);
              }
            }}
            style={{
              background: pushStatus === 'success' ? 'rgba(0,212,170,0.2)' : pushStatus === 'error' ? 'rgba(255,56,0,0.2)' : 'rgba(196,77,255,0.15)',
              border: `1px solid ${pushStatus === 'success' ? '#00d4aa' : pushStatus === 'error' ? '#ff3800' : 'rgba(196,77,255,0.4)'}`,
              color: pushStatus === 'success' ? '#00d4aa' : pushStatus === 'error' ? '#ff3800' : '#c44dff',
            }}
          >
            {pushStatus === 'pushing' ? '⏳ Pushing...' : pushStatus === 'success' ? '✓ Live!' : pushStatus === 'error' ? '✗ Failed' : '🚀 Push to Server'}
          </button>
        </div>
      </div>

      {/* Save flash */}
      {saveFlash && (
        <div style={{
          position: 'fixed',
          top: '80px',
          right: '24px',
          zIndex: 200,
          padding: '12px 24px',
          background: '#00d4aa',
          color: '#000',
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '11px',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.1em',
          boxShadow: '4px 4px 0 #000',
          animation: 'slide-up 0.3s ease',
        }}>
          ✓ Config Saved
        </div>
      )}
    </div>
  );
}
