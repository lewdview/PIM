import { useCallback, useEffect, useState } from 'react';
import { fetchMinted, type Minted } from '../lib/packStock';

/** The live copy counters. `minted` stays null until they load; `failed` says they didn't. */
export function usePackStock() {
  const [minted, setMinted] = useState<Minted | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(() => {
    fetchMinted().then((m) => { setMinted(m); setFailed(false); }).catch((e) => { console.error('Stock count failed:', e); setFailed(true); });
  }, []);
  useEffect(refresh, [refresh]);
  return { minted, failed, refresh };
}
