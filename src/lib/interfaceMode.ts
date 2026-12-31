/**
 * How PIM is shown: the classic pages, or first person, where home is a room you sit in.
 * It stays on this device, not in the account: a phone and a headset can want different ones.
 */
import { useSyncExternalStore } from 'react';

export type InterfaceMode = 'classic' | 'first-person';
export const INTERFACE_KEY = 'pim_interface';
const listeners = new Set<() => void>();

export function getInterfaceMode(): InterfaceMode {
  try { return localStorage.getItem(INTERFACE_KEY) === 'first-person' ? 'first-person' : 'classic'; } catch { return 'classic'; }
}

export function setInterfaceMode(mode: InterfaceMode): void {
  try { localStorage.setItem(INTERFACE_KEY, mode); } catch { /* private browsing: it lasts until the page closes */ }
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => { listeners.add(fn); window.addEventListener('storage', fn); return () => { listeners.delete(fn); window.removeEventListener('storage', fn); }; };
export const useInterfaceMode = (): InterfaceMode => useSyncExternalStore(subscribe, getInterfaceMode, () => 'classic');

/** The room needs WebGL 2. Without it home stays classic, whatever was picked. */
let webgl: boolean | undefined;
export function canShowRoom(): boolean {
  if (webgl === undefined) { try { webgl = !!document.createElement('canvas').getContext('webgl2'); } catch { webgl = false; } }
  return webgl;
}
