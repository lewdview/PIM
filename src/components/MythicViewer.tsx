/**
 * MythicViewer.tsx: picks a Mythic up. The card is its own page (public/mythics), shown full screen, so its
 * drawing and sound only run while it's open.
 */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { MYTHICS, mythicUrl } from '../lib/gen1Mythics';
import { useGlobalPlayer } from '../store/useGlobalPlayer';
import { useVaultStore } from '../store/useVaultStore';

export default function MythicViewer({ cardId, edition, back, onClose }: { cardId: string; edition?: number; /** Open on the back, as for a dedication. */ back?: boolean; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const username = useVaultStore((s) => s.username);
  const url = mythicUrl(cardId, edition, username || undefined, back ? 'back' : undefined);
  useEffect(() => {
    useGlobalPlayer.getState().stop();
    const d = box.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  if (!url) return null;
  return createPortal(
    // Clicks bubble through React to the card underneath, so they stop here.
    <dialog ref={box} aria-label={`${MYTHICS[cardId].title} Mythic`} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.stopPropagation()}
      style={{ position: 'fixed', inset: 0, width: '100vw', height: '100dvh', maxWidth: 'none', maxHeight: 'none', margin: 0, padding: 0, border: 0, background: '#14041f' }}>
      <iframe src={url} title={`${MYTHICS[cardId].title} Mythic`} allow="autoplay" style={{ width: '100%', height: '100%', border: 0, display: 'block' }} />
      <button type="button" onClick={onClose}
        style={{ position: 'absolute', top: 'calc(12px + env(safe-area-inset-top))', right: 16, minHeight: 44, padding: '0 20px', borderRadius: 99, border: 0, background: '#fff4dc', color: '#14041f', fontWeight: 700, cursor: 'pointer' }}>
        Close
      </button>
    </dialog>, document.body);
}
