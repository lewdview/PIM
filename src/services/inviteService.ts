import { supabase } from './supabaseClient';

// Player invites: /claw?invite=CODE. The friend gets a claw pull for joining with an email,
// the inviter gets one when that friend clears a song. All rules live in
// supabase/migrations/20261217160000_player_invites.sql.

const PENDING_KEY = 'pim_pending_invite';
/** Fired when pulls were added outside the claw page. */
export const CLAW_CREDITS_EVENT = 'pim_claw_credits_changed';

export interface MyInvite { code: string; joined: number; paid: number; maxPaid: number; newPulls: number }

/** Save ?invite= from the URL so it survives the tutorial and sign-in. The first invite wins. */
export function captureInvite(): void {
  try {
    const code = new URLSearchParams(window.location.search).get('invite')?.trim().toLowerCase();
    if (code && /^[a-z0-9]{4,32}$/.test(code) && !localStorage.getItem(PENDING_KEY)) {
      localStorage.setItem(PENDING_KEY, code);
    }
  } catch { /* storage blocked */ }
}

export function getPendingInvite(): string | null {
  try { return localStorage.getItem(PENDING_KEY); } catch { return null; }
}

let claiming = false;

/** Claim a saved invite. Returns the pulls added, or 0. */
export async function claimPendingInvite(): Promise<number> {
  const code = getPendingInvite();
  if (!code || claiming) return 0;
  claiming = true;
  try {
    const { data, error } = await supabase.rpc('claim_invite', { p_code: code });
    if (error) throw error;
    // Not signed in with an email yet: keep the invite for later.
    if (data?.error === 'NEEDS_EMAIL' || data?.error === 'NOT_SIGNED_IN') return 0;
    try { localStorage.removeItem(PENDING_KEY); } catch { /* storage blocked */ }
    if (!data?.success) return 0;
    window.dispatchEvent(new Event(CLAW_CREDITS_EVENT));
    return data.pulls ?? 0;
  } catch (err) {
    console.warn('Invite not claimed yet:', err);
    return 0;
  } finally {
    claiming = false;
  }
}

export async function getMyInvite(): Promise<MyInvite | null> {
  try {
    const { data, error } = await supabase.rpc('get_my_invite');
    if (error) throw error;
    return data?.success ? data as MyInvite : null;
  } catch (err) {
    console.warn('Invite link unavailable:', err);
    return null;
  }
}

export const inviteUrl = (code: string) => `https://pim.th3scr1b3.art/claw?invite=${code}`;
