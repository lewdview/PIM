/** Earning a song's Dedicated card: supabase/migrations/20261228090000_gen1_mythics.sql. */
import { supabase } from '../services/supabaseClient';

export type DedicatedClaim = { ok: true; cardId: string; place: number; fresh: boolean } | { ok: false; reason: 'no-combo' | 'error' };
/** Ask for the Dedicated card. The server checks the player's saved runs, so this can be called after any of them. */
export async function claimDedicated(songId: string): Promise<DedicatedClaim> {
  const { data, error } = await supabase.rpc('claim_dedicated_mythic', { p_song_id: songId });
  if (error) { console.warn('Dedicated card claim failed:', error.message); return { ok: false, reason: 'error' }; }
  if (!data?.success) return { ok: false, reason: data?.error === 'NO_FULL_COMBO' ? 'no-combo' : 'error' };
  return { ok: true, cardId: data.cardId, place: data.place, fresh: !data.alreadyOwned };
}
