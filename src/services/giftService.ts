import { supabase } from './supabaseClient';
import { getMyInvite } from './inviteService';
import { extractDetailedError, mapEdgeCards, type OwnedCard } from './vaultService';

// Friend packs: one free pack a day to send, /gift/CODE. The rules live in
// supabase/migrations/20261229120000_friend_packs_and_gen1_dashboard.sql.

export interface MyGift { url: string; opened: boolean; openedEver: number }
export interface GiftInfo { found: boolean; from?: string | null; opened?: boolean; expired?: boolean }

/** Today's link. It carries the player's invite too, so a new friend also earns you both a claw pull. */
export async function getMyGift(): Promise<MyGift | null> {
  const [{ data, error }, invite] = await Promise.all([supabase.rpc('get_my_gift'), getMyInvite()]);
  if (error || !data?.success) return null;
  return { url: `https://pim.th3scr1b3.art/gift/${data.code}${invite ? `?invite=${invite.code}` : ''}`, opened: data.opened, openedEver: data.openedEver };
}

export async function peekGift(code: string): Promise<GiftInfo> {
  const { data, error } = await supabase.rpc('peek_gift', { p_code: code });
  if (error) throw error;
  return data as GiftInfo;
}

export async function openGift(code: string): Promise<OwnedCard[]> {
  const { data, error } = await supabase.functions.invoke('vault-engine', { body: { action: 'openGift', payload: { code } } });
  if (error || !data?.success) throw new Error((await extractDetailedError(error)) || data?.error || 'That didn’t go through. Try again.');
  return mapEdgeCards(data.cards ?? []);
}
