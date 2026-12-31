// ════════════════════════════════════════════════════════════════════════════════
// RoomPage.tsx — PIM in first person (/room, and /home when it's your interface).
// The same cards, packs and sparks as the classic pages, sitting in a room you look around.
// Any screen can show it; a headset walks into the same room with "Enter VR".
// The room itself is src/room/createRoom.ts. This page feeds it the player's account and draws
// the few words and buttons a flat screen needs.
// ════════════════════════════════════════════════════════════════════════════════

import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useAuthStore } from '../store/useAuthStore';
import { useVaultStore } from '../store/useVaultStore';
import { useGlobalPlayer } from '../store/useGlobalPlayer';
import { setInterfaceMode, useInterfaceMode } from '../lib/interfaceMode';
import { loadOpts } from '../lib/options';
import { hasFoil, openWaxFoils } from '../lib/waxFoils';
import { dailyCardId, getGen1CoverUrl, isBoxTopper, isGen1Live } from '../lib/gen1';
import { getFeaturedDay } from '../utils/dayCalc';
import catalog from '../data/song_catalog.json';
import type { OwnedCard, VaultCard } from '../services/vaultService';
import { binderSections, loanCard, toRoomCard, wallSongs, type RoomCard } from '../room/roomData';
import { createRoom } from '../room/createRoom';
import ShardDrops, { shardDrops } from '../components/ShardDrops';
import UltraRewardModal from '../components/UltraRewardModal';
import '../styles/room.css';

interface RoomUi { mode: string; spot: string; playing: boolean; hint: string; acts: { label: string; run: () => void }[]; auto?: boolean; canSkip?: boolean; inVR?: boolean }
interface Room { look(where: string): void; enterVR(): Promise<void>; volume(v: number): void; eject(): void; skip(): void; auto(): void; update(more: { cards?: RoomCard[]; sparks?: number }): void; dispose(): void; test: unknown }

const PACK = 5;
const PLACES = [['packs', 'Packs'], ['binder', 'Binder'], ['pim', 'PIM'], ['scores', 'Scores']] as const;
const soundLevel = () => { const o = loadOpts(); return o.sfxEnabled ? o.sfxVolume : 0; };

/** Labels are painted once, so their fonts have to be here first. A slow connection gets the room anyway. */
const fonts = () => Promise.race([Promise.all(['60px Anton', '40px "Instrument Serif"', 'italic 40px "Instrument Serif"', '700 30px "JetBrains Mono"'].map((f) => document.fonts.load(f).catch(() => []))), new Promise((ok) => setTimeout(ok, 2500))]);

/** Today's song, lent for the day. */
function todaysLoan(): RoomCard | null {
  const day = getFeaturedDay(), s = (catalog as unknown as { day: number; title: string; bpm: number; mood: string; coverArt: string; audioUrl: string }[]).find((x) => x.day === day);
  if (!s) return null;
  const gen1 = isGen1Live();
  return loanCard(gen1 ? dailyCardId() : `card-${day}`, { day, title: s.title, mood: s.mood, tempo: s.bpm, rarity: 'common', coverUrl: (gen1 && getGen1CoverUrl(day, 'common')) || s.coverArt, audioUrl: s.audioUrl } as unknown as VaultCard);
}

const asRoomCards = (cards: OwnedCard[]) => cards.filter((c) => c.card?.day).map(toRoomCard);

/** The wax packs waiting to be opened: the topper, if there is one, and everything else five to a pack. */
function waitingPacks(): { packs: OwnedCard[][]; topper: OwnedCard | null } {
  const { revealCards, revealPackMeta } = useVaultStore.getState();
  if (revealPackMeta?.category !== 'wax') return { packs: [], topper: null };
  const cards = revealCards.filter((c) => !isBoxTopper(c.card.day));
  return { packs: Array.from({ length: Math.ceil(cards.length / PACK) }, (_, i) => cards.slice(i * PACK, i * PACK + PACK)), topper: revealCards.find((c) => isBoxTopper(c.card.day)) ?? null };
}

export default function RoomPage() {
  const [, setLocation] = useLocation();
  const canvas = useRef<HTMLCanvasElement>(null), room = useRef<Room | null>(null);
  const [ui, setUi] = useState<RoomUi | null>(null), [failed, setFailed] = useState(false), [headset, setHeadset] = useState(false);
  const [extras, setExtras] = useState<OwnedCard[]>([]), [ultra, setUltra] = useState(false);
  const mode = useInterfaceMode(), optionsOpen = useVaultStore((s) => s.optionsModalOpen);
  const signedOut = useAuthStore((s) => !s.user || !!s.user.is_anonymous), setShowAuthModal = useAuthStore((s) => s.setShowAuthModal);

  useEffect(() => { navigator.xr?.isSessionSupported('immersive-vr').then(setHeadset, () => {}); }, []);

  useEffect(() => {
    useGlobalPlayer.getState().stop();
    let gone = false, stop = () => {};
    void (async () => {
      const dev = import.meta.env.DEV ? new URLSearchParams(window.location.search).get('devRoom') : null;
      if (dev) { const { fillDevRoom } = await import('../dev/devRoom'); if (gone) return; fillDevRoom(dev); }
      await fonts(); if (gone) return;
      const store = useVaultStore.getState(), { packs, topper } = waitingPacks();
      // Cards from packs that just arrived may not be in the loaded collection yet.
      const everything = () => { const have = useVaultStore.getState().collection, ids = new Set(have.map((c) => c.id)); return asRoomCards([...have, ...[...packs.flat(), ...(topper ? [topper] : [])].filter((c) => !ids.has(c.id))]); };
      try {
        const live = createRoom(canvas.current, {
          cards: everything(), sections: binderSections(), wall: wallSongs(), sparks: store.tokenBalance, loan: todaysLoan(),
          packs: packs.map(asRoomCards), isBox: packs.length > 1 || !!topper, topper: topper && toRoomCard(topper),
        }, {
          ui: (next: RoomUi) => { if (!gone) setUi(next); },
          foils: async () => { if (!packs.flat().some(hasFoil)) return {}; const won = await openWaxFoils(); void useVaultStore.getState().loadVaultData(true); return won; },
          // What's still sealed stays in the store, so leaving halfway through a box keeps the rest of it.
          opened: (left: number, topperInside: boolean, justOpened: RoomCard[]) => {
            const s = useVaultStore.getState(), rest = [...(left ? packs.slice(-left).flat() : []), ...(topperInside && topper ? [topper] : [])];
            if (rest.length && s.revealPackMeta) s.startReveal(rest, s.revealPackMeta); else s.endReveal();
            const ids = new Set(justOpened.map((c) => c.id)), just = packs.flat().filter((c) => ids.has(c.id));
            if (shardDrops(just).length) setExtras(just);
            if (just.some((c) => c.ultraReward)) setUltra(true);
          },
          shop: () => setLocation('/next-vault?gen=1'),
          mainGame: (songId: string) => setLocation(`/play/${songId}`),
        }) as Room;
        room.current = live; live.volume(soundLevel());
        const unsubscribe = useVaultStore.subscribe((s, was) => { if (s.collection !== was.collection) live.update({ cards: everything() }); if (s.tokenBalance !== was.tokenBalance) live.update({ sparks: s.tokenBalance }); });
        stop = () => { unsubscribe(); live.dispose(); room.current = null; };
        if (import.meta.env.DEV) (window as unknown as { room: unknown }).room = live;
      } catch (e) { console.error('[room]', e); if (!gone) setFailed(true); }
    })();
    return () => { gone = true; stop(); };
  }, [setLocation]);

  // The options menu opens over the room, and its sound settings count here too.
  useEffect(() => { if (!optionsOpen) room.current?.volume(soundLevel()); }, [optionsOpen]);
  // A level takes the whole screen.
  const playing = !!ui?.playing;
  useEffect(() => { document.documentElement.classList.toggle('room-playing', playing); return () => document.documentElement.classList.remove('room-playing'); }, [playing]);

  const classic = () => { setInterfaceMode('classic'); setLocation('/home'); };

  if (failed) return (
    <div className="room room-failed"><h1>The room didn’t open</h1><p>This browser couldn’t draw it. Everything you own is still in the classic view.</p><button type="button" className="is-main" onClick={classic}>Classic view</button></div>
  );

  // Showing a card or opening a pack gets the screen to itself.
  const quiet = ui?.spot === 'show' || ui?.mode === 'busy' || ui?.mode === 'foil';
  return (
    <div className={`room${playing ? ' is-playing' : ''}${quiet ? ' is-quiet' : ''}`}>
      <canvas ref={canvas} tabIndex={-1} aria-label="A desk in a poster room with your card packs, your binder and the PIM" />
      <div className="room-top">
        <nav aria-label="Look at">{PLACES.map(([id, label]) => <button key={id} type="button" aria-pressed={ui?.spot === id} onClick={() => room.current?.look(id)}>{label}</button>)}</nav>
        <div className="room-side">
          {headset && <button type="button" className="is-main" onClick={() => room.current?.enterVR().catch((e: unknown) => console.error('[room] VR', e))}>Enter VR</button>}
          {signedOut && <button type="button" onClick={() => setShowAuthModal(true)}>Sign in</button>}
          {mode === 'first-person' ? <button type="button" onClick={classic}>Classic view</button> : <button type="button" onClick={() => setInterfaceMode('first-person')}>Make this my home</button>}
        </div>
      </div>
      {playing ? (
        <div className="room-foot">
          <p aria-live="polite">{ui?.hint}</p>
          <div>
            <button type="button" onClick={() => room.current?.eject()}>Eject the card</button>
            {ui?.canSkip && <button type="button" onClick={() => room.current?.skip()}>Skip to the last stage</button>}
            <button type="button" aria-pressed={!!ui?.auto} onClick={() => room.current?.auto()}>Let it play itself</button>
          </div>
        </div>
      ) : (
        <div className="room-foot">
          <p aria-live="polite">{ui ? ui.hint : 'Setting up the back room'}</p>
          <div>{ui?.acts.map((a, i) => <button key={a.label} type="button" className={i ? undefined : 'is-main'} onClick={a.run}>{a.label}</button>)}</div>
        </div>
      )}
      {extras.length > 0 && !playing && (
        <section className="room-extras" aria-label="Also in that pack"><ShardDrops cards={extras} /><button type="button" onClick={() => setExtras([])}>Got it</button></section>
      )}
      <UltraRewardModal isOpen={ultra} onClose={() => setUltra(false)} isFreshFind />
    </div>
  );
}
