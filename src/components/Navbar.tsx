// ════════════════════════════════════════════════════════════════════════════════
// Navbar.tsx: the slim bar at the top of every page, and the one menu behind it.
// The menu is split down the middle: Gen 1 and its weekly story, Gen 0 and its campaign,
// then the poem maker, then everything else in three short lists. Destinations live in nav/navConfig.ts.
// ════════════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { Search } from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore';
import { useVaultStore } from '../store/useVaultStore';
import { useDisplayMode } from '../store/useDisplayMode';
import { useNotificationStore } from '../store/useNotificationStore';
import { useGlobalPlayer } from '../store/useGlobalPlayer';
import GuideModal from './GuideModal';
import LiveActivity from './LiveActivity';
import PoemStarter from './PoemStarter';
import { haptics } from '../utils/haptics';
import { farcasterService } from '../services/farcasterService';
import { getIdenticon } from '../utils/identicon';
import { audioManager } from '../game/audio';
import { storyNow } from '../lib/gen1Story';
import { HOME_PATH, NAV_SECTIONS, OPEN_GUIDE_EVENT, SISTER_SITES, visibleItems, type NavItem, type NavSectionId } from './nav/navConfig';
import '../styles/stageShell.css';
import './nav/menu.css';

const section = (id: NavSectionId) => NAV_SECTIONS.find((s) => s.id === id)!;

function useIdentity() {
  const { user } = useAuthStore();
  const displayName = useVaultStore((s) => s.displayName);
  const avatarUrl = useVaultStore((s) => s.avatarUrl);
  const isAnonymous =
    !user ||
    user.is_anonymous ||
    user.app_metadata?.provider === 'anonymous' ||
    (!user.email && !user.user_metadata?.wallet && !user.user_metadata?.wallet_address);

  const name = (() => {
    if (!user) return null;
    if (isAnonymous) {
      const fc = farcasterService.getUser()?.username;
      return fc ? `@${fc}` : farcasterService.isFarcaster() ? 'Farcaster guest' : 'Guest';
    }
    if (displayName) return displayName;
    const cleaned = user.email?.split('@')[0];
    if (cleaned?.startsWith('0x') && cleaned.length === 42) return `${cleaned.slice(0, 6)}…${cleaned.slice(-4)}`;
    return cleaned || user.id.slice(0, 8);
  })();

  return { signedIn: !!user && !isAnonymous, name, avatarUrl, ident: getIdenticon(user?.id || '', displayName) };
}

export default function Navbar() {
  const [location] = useLocation();
  const query = useSearch();
  const tokenBalance = useVaultStore((s) => s.tokenBalance);
  const sparksKnown = useVaultStore((s) => s.hasLoadedData || s.tokenBalance > 0);
  const setOptionsModalOpen = useVaultStore((s) => s.setOptionsModalOpen);
  const setCommandPaletteOpen = useVaultStore((s) => s.setCommandPaletteOpen);
  const unread = useNotificationStore((s) => s.unreadCount);
  const hasTrack = useGlobalPlayer((s) => Boolean(s.currentTrack));
  const { is4K, toggle: toggle4K, detectCapability } = useDisplayMode();
  const { signOut, status, setShowAuthModal } = useAuthStore();
  const me = useIdentity();

  const [open, setOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), sheet = useRef<HTMLDivElement>(null);

  useEffect(() => { detectCapability(); }, [detectCapability]);

  // Pages leave room for the player bar while a song is loaded.
  useEffect(() => {
    document.body.style.setProperty('--pim-dock-lift', hasTrack ? '72px' : '0px');
    return () => { document.body.style.removeProperty('--pim-dock-lift'); };
  }, [hasTrack]);

  useEffect(() => { setOpen(false); }, [location, query]);

  useEffect(() => {
    if (!open) return;
    const back = trigger.current, html = document.documentElement, was = html.style.overflow;
    html.style.overflow = 'hidden';
    sheet.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key !== 'Tab' || !sheet.current) return;
      // Keep Tab between the menu and its close button.
      const stops = [back!, ...Array.from(sheet.current.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)'))];
      const at = stops.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey ? at === 0 : at === stops.length - 1) { e.preventDefault(); stops[e.shiftKey ? stops.length - 1 : 0].focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); html.style.overflow = was; back?.focus({ preventScroll: true }); };
  }, [open]);

  useEffect(() => {
    const show = () => setGuideOpen(true);
    window.addEventListener(OPEN_GUIDE_EVENT, show);
    return () => window.removeEventListener(OPEN_GUIDE_EVENT, show);
  }, []);

  const tap = (volume = 0.25) => { haptics.lightTap(); audioManager.playSfx('tap_nav', volume); };
  const search = () => { tap(0.2); setOpen(false); setCommandPaletteOpen(true); };

  const run = useCallback((item: NavItem) => {
    tap(0.3);
    if (item.action === 'hdr') return toggle4K();
    if (item.action === 'options') setOptionsModalOpen(true);
    else if (item.action === 'guide') setGuideOpen(true);
    else if (item.action === 'notifications') useNotificationStore.getState().setIsOpen(true);
    setOpen(false);
  }, [setOptionsModalOpen, toggle4K]);

  const isHere = (to: string) => {
    const [path, q] = to.split('?');
    if (q) return location === path && new URLSearchParams(query).get('gen') === new URLSearchParams(q).get('gen');
    return location === path || (path !== '/vault' && location.startsWith(`${path}/`));
  };
  const row = (item: NavItem) => {
    const tag = item.action === 'hdr' ? (is4K ? 'On' : 'Off') : item.action === 'notifications' && unread > 0 ? `${unread} new` : null;
    const body = <>{item.label}{tag && <small>{tag}</small>}</>;
    return (
      <li key={item.id}>
        {item.to
          ? <Link to={item.to} aria-current={isHere(item.to) ? 'page' : undefined} onClick={() => run(item)}>{body}</Link>
          : <button type="button" onClick={() => run(item)} {...(item.action === 'hdr' ? { role: 'switch', 'aria-checked': is4K } : {})}>{body}</button>}
      </li>
    );
  };

  const story = storyNow();
  const half = (id: 'gen1' | 'gen0', lead: string, line: string, cta: string) => {
    const s = section(id), [main, ...rest] = s.items;
    return (
      <section className={`menu-gen is-${id}`} aria-labelledby={`menu-${id}`}>
        <i className="menu-disc" aria-hidden />
        <h2 id={`menu-${id}`}>{s.label}</h2>
        <Link to={main.to!} className="menu-lead" aria-current={isHere(main.to!) ? 'page' : undefined} onClick={() => run(main)}>
          <strong>{lead}</strong><span>{line}</span><b>{cta}</b>
        </Link>
        <ul>{rest.map(row)}</ul>
      </section>
    );
  };

  return (
    <>
      <header className="bar" data-open={open || undefined}>
        <Link to={HOME_PATH} className="bar-logo" aria-label="PIM home" onClick={() => { tap(0.2); setOpen(false); }}>
          <img src="/data/logos/top_left_site.png" alt="" width={170} height={38} />
        </Link>
        <nav className="bar-gens" aria-label="Modes">
          <Link to="/story" aria-current={isHere('/story') ? 'page' : undefined} onClick={() => tap(0.2)}>Gen 1 story</Link>
          <Link to="/campaign" aria-current={isHere('/campaign') || location.startsWith('/chapter') ? 'page' : undefined} onClick={() => tap(0.2)}>Gen 0 campaign</Link>
          <Link to="/chain" aria-current={isHere('/chain') ? 'page' : undefined} onClick={() => tap(0.2)}>Poem maker</Link>
          <Link to="/next-vault" aria-current={location === '/next-vault' ? 'page' : undefined} onClick={() => tap(0.2)}>Shop</Link>
        </nav>
        <div className="bar-right">
          <LiveActivity />
          <button type="button" className="bar-icon" onClick={search} aria-label="Search songs, cards and modes" title="Search ( / )"><Search size={20} /></button>
          <Link to="/vault/earn" className="bar-sparks" onClick={() => tap(0.2)} aria-label={sparksKnown ? `${tokenBalance.toLocaleString()} sparks. Get more` : 'Sparks. Get more'}>{sparksKnown ? tokenBalance.toLocaleString() : '…'} V⚡</Link>
          <button ref={trigger} type="button" className="bar-menu" aria-expanded={open} aria-controls="pim-menu" onClick={() => { tap(); setOpen(!open); }}>
            {open ? 'Close' : 'Menu'}{!open && unread > 0 && <i aria-label={`${unread} new messages`} role="img" />}
          </button>
        </div>
      </header>

      {open && (
        <div className="menu" id="pim-menu" ref={sheet} role="dialog" aria-modal="true" aria-label="Menu" tabIndex={-1}>
          <div className="menu-gens">
            {half('gen1', story.title, story.line, story.open ? 'Open this week' : 'See what’s coming')}
            {half('gen0', 'Campaign', 'The year in twelve chapters. Clear one to open the next.', 'Play the campaign')}
          </div>
          <PoemStarter title="Make a poem" onGo={() => { tap(0.3); setOpen(false); }} />
          <div className="menu-rest">
            {(['play', 'cards', 'you'] as const).map((id) => (
              <section key={id} aria-labelledby={`menu-${id}`}>
                <h2 id={`menu-${id}`}>{section(id).label}</h2>
                <ul>{visibleItems(section(id).items).map(row)}</ul>
              </section>
            ))}
          </div>
          <footer className="menu-foot">
            {me.signedIn ? (
              <div className="menu-me">
                {me.avatarUrl ? <img src={me.avatarUrl} alt="" /> : <span style={{ background: me.ident.bgColor }}>{me.ident.initials}</span>}
                <b>{me.name}</b>
                <button type="button" onClick={() => signOut()}>Sign out</button>
              </div>
            ) : (
              <div className="menu-me">
                <b>{me.name === 'Guest' || !me.name ? 'Playing as a guest' : me.name}</b>
                <button type="button" disabled={status === 'loading'} onClick={() => { tap(); setOpen(false); setShowAuthModal(true); }}>{status === 'loading' ? 'Signing in…' : 'Sign in to keep your cards'}</button>
              </div>
            )}
            <ul>{SISTER_SITES.map((s) => <li key={s.href}><a href={s.href}>{s.label}</a></li>)}</ul>
          </footer>
        </div>
      )}

      <GuideModal isOpen={guideOpen} onClose={() => setGuideOpen(false)} />
    </>
  );
}
