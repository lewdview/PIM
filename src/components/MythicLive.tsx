/**
 * MythicLive.tsx: a Mythic's own moment, playing on the card itself while it's hovered or selected. It's the same page
 * MythicViewer opens, asked for the card alone. Only mounted while the card is awake, so a grid never runs more than one.
 */
import { useEffect, useRef, useState } from 'react';
import { MYTHICS, mythicUrl } from '../lib/gen1Mythics';

export default function MythicLive({ cardId, edition, onTap }: { cardId: string; edition?: number; onTap: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const tap = useRef(onTap);
  tap.current = onTap;
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      if (e.data?.pim === 'ready') setReady(true);
      if (e.data?.pim === 'tap') tap.current();
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, []);
  return (
    <iframe ref={frame} src={mythicUrl(cardId, edition, undefined, 'live')!} title={`${MYTHICS[cardId].title} Mythic, playing`} tabIndex={-1}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, opacity: ready ? 1 : 0, pointerEvents: ready ? 'auto' : 'none', transition: 'opacity .25s' }} />
  );
}
