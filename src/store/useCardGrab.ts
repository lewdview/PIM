/** The quick "you got a card" burst before a song starts (components/CardGrab.tsx). */
import { create } from 'zustand';
import type { OwnedCard } from '../services/vaultService';
import { useVaultStore } from './useVaultStore';

/** How long the burst runs. The song waits for it, so it stays short. */
export const GRAB_MS = 2700;

export const useCardGrab = create<{ card: OwnedCard | null; /** Over, but still covering the page while the song's comes up. */ leaving: boolean; finish: () => void }>(() => ({ card: null, leaving: false, finish: () => {} }));

/** Show a card being won. Resolves when it's over or skipped, and always resolves, so a song can wait on it. */
export function grabCard(card: OwnedCard): Promise<void> {
  // Nobody would see it from inside a headset.
  if (window.location.pathname.startsWith('/vr')) return Promise.resolve();
  useCardGrab.getState().finish();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      useCardGrab.setState({ leaving: true, finish: () => {} });
      setTimeout(() => { if (useCardGrab.getState().card === card) useCardGrab.setState({ card: null, leaving: false }); }, 480);
      resolve();
    };
    const timer = setTimeout(finish, GRAB_MS);
    useCardGrab.setState({ card, leaving: false, finish });
  });
}

/** Claim today's free card on the way into its song, and show it if there was one to claim. */
export async function claimOnTheWay(day: number): Promise<OwnedCard | null> {
  const card = await useVaultStore.getState().silentClaimDailyDrop(day);
  if (card) await grabCard(card);
  return card;
}
