/** Foil sticks from Gen 1 wax packs. The server rolls and pays them: supabase/migrations/20261227180000_wax_foil_sticks.sql. */
import { supabase } from '../services/supabaseClient';
import { isBoxTopper, isGen1Card } from './gen1';
import type { OwnedCard } from '../services/vaultService';

export type FoilPrize = 'sparks' | 'claw' | 'level_up' | 'pick_day';

/** `heat` is how far the metal colours when you rub it, so better prizes run hotter. */
export const FOIL_PRIZES: Record<FoilPrize, { art: number; heat: number; chance: number; name: string; paid: string }> = {
  sparks: { art: 0, heat: 0.18, chance: 45, name: '100 sparks', paid: '100 sparks added.' },
  claw: { art: 1, heat: 0.36, chance: 30, name: 'a free claw pull', paid: 'It’s waiting at the bonus claw.' },
  level_up: { art: 2, heat: 0.56, chance: 15, name: 'a level up for one card', paid: '150 sparks added, the price of one level up in the Forge.' },
  pick_day: { art: 3, heat: 0.77, chance: 10, name: 'a card from any day you pick', paid: '275 sparks added, the price of one targeted pull.' },
};

/** Does this copy carry a foil? */
export const hasFoil = (c: OwnedCard) => c.source === 'pack_wax' && c.card.rarity === 'legendary' && isGen1Card(c) && !isBoxTopper(c.card.day);

/** Pay any foils this player hasn't been paid for, and return the prize of each foil card by copy id. */
export async function openWaxFoils(): Promise<Record<string, FoilPrize>> {
  const { data, error } = await supabase.rpc('open_wax_foils');
  if (error) throw error;
  return (data ?? {}) as Record<string, FoilPrize>;
}
