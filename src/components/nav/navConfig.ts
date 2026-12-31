// ════════════════════════════════════════════════════════════════════════════════
// navConfig.ts — One source of truth for the app shell's destinations.
// The menu and super search both read from here, so a
// new page only needs adding once.
// ════════════════════════════════════════════════════════════════════════════════

import type { LucideIcon } from 'lucide-react';
import {
  Gamepad2, Waypoints, Compass, CalendarDays, Trophy, GraduationCap, BookOpenText, Sun,
  Armchair, Home, Layers, Package, Gem, Bomb, BookOpen, Flame, Sparkles, Image,
  BarChart3, Zap, Gift, Disc3, Crown,
  User, SlidersHorizontal, Monitor, Bell, LifeBuoy, FileText, PenTool,
} from 'lucide-react';

export type NavSectionId = 'gen1' | 'gen0' | 'play' | 'cards' | 'you';

/** Non-route actions the shell knows how to run. */
export type NavAction = 'options' | 'guide' | 'notifications' | 'hdr';

export interface NavItem {
  id: string;
  label: string;
  desc: string;
  icon: LucideIcon;
  to?: string;
  action?: NavAction;
  /** Extra words super search matches on. */
  keywords?: string[];
  devOnly?: boolean;
}

export interface NavSection {
  id: NavSectionId;
  label: string;
  accent: string;
  icon: LucideIcon;
  /** Where tapping the section itself goes. */
  home: string;
  items: NavItem[];
}

// Each generation has its own way to play: Gen 1 tells a story a week, Gen 0 is the campaign.
export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'gen1', label: 'Gen 1', accent: '#7d9bff', icon: BookOpenText, home: '/story',
    items: [
      { id: 'story', label: 'Weekly story', to: '/story', icon: BookOpenText, desc: 'A new episode every Friday, told in songs', keywords: ['gen 1', 'episode', 'week', 'story', 'reboot', 'friday', 'new song'] },
      { id: 'daily', label: 'Today’s song', to: '/daily', icon: Sun, desc: 'Play it before it changes', keywords: ['daily', 'drop', 'today', 'stage'] },
      { id: 'gen1-packs', label: 'Wax packs', to: '/next-vault?gen=1', icon: Sparkles, desc: 'Gen 1 packs and hobby boxes', keywords: ['gen 1', 'wax', 'shop', 'packs', 'hobby box', 'store', 'record'] },
      { id: 'audius', label: 'Beyond 365', to: '/audius', icon: Disc3, desc: 'Albums and new songs from Audius', keywords: ['audius', 'albums', 'beyond 365', 'afterlife', 'that one girl', 'against a wall', 'stream', 'listen'] },
    ],
  },
  {
    id: 'gen0', label: 'Gen 0', accent: '#ff7a4d', icon: Compass, home: '/campaign',
    items: [
      { id: 'campaign', label: 'Campaign', to: '/campaign', icon: Compass, desc: 'Twelve chapters, one for each month', keywords: ['gen 0', 'chapters', 'months', 'roadmap', 'progress'] },
      { id: 'timeline', label: 'All 365 songs', to: '/365', icon: CalendarDays, desc: 'Every song, day by day', keywords: ['archive', 'calendar', 'timeline', 'days', '365'] },
      { id: 'gen0-packs', label: 'Foil packs', to: '/next-vault?gen=0', icon: Package, desc: 'Foil, Bombshell, Elite and Set Completer', keywords: ['gen 0', 'foil', 'elite', 'shop', 'packs', 'completer', 'store', 'record'] },
      { id: 'bombshells', label: 'Bombshells', to: '/bombshells', icon: Bomb, desc: 'Variant covers and month rewards', keywords: ['variants', 'covers', 'month'] },
    ],
  },
  {
    id: 'play', label: 'Play', accent: '#FF1E8C', icon: Gamepad2, home: '/arcade',
    items: [
      { id: 'arcade', label: 'Arcade', to: '/arcade', icon: Gamepad2, desc: 'Jump straight into a song', keywords: ['play', 'game', 'rhythm', 'engine', 'quick', 'pim'] },
      { id: 'awards', label: 'Award play', to: '/songs', icon: Trophy, desc: 'Hand-picked songs and medal tiers', keywords: ['awards', 'curated', 'select', 'songs'] },
      { id: 'chain', label: 'Poem maker', to: '/chain', icon: Waypoints, desc: 'Join lyrics by the words songs share', keywords: ['word chain', 'words', 'connector', 'lyrics', 'poem', 'chain', 'radio', 'explore'] },
      { id: 'weekly-top5', label: 'Weekly top 5', to: '/audius', icon: Crown, desc: 'Play 5 trending Audius songs, win claw pulls', keywords: ['contest', 'weekly', 'audius', 'trending', 'top 5', 'claw', 'prize'] },
      { id: 'leaderboard', label: 'Leaderboard', to: '/vault/leaderboard', icon: BarChart3, desc: 'Global accuracy and prestige ranks', keywords: ['rank', 'scores', 'top', 'high score', 'prestige', 'compete'] },
      { id: 'room', label: 'Back room', to: '/room', icon: Armchair, desc: 'Your packs, binder and PIM in first person, or in VR', keywords: ['first person', 'fpv', 'vr', 'headset', 'quest', 'room', '3d', 'immersive', 'interface'] },
      { id: 'academy', label: 'Learn to play', to: '/tutorial', icon: GraduationCap, desc: 'Three moves, one page', keywords: ['tutorial', 'learn', 'training', 'controls', 'mechanics', 'flight academy'] },
    ],
  },
  {
    id: 'cards', label: 'Cards', accent: '#FFB800', icon: Layers, home: '/vault/collection',
    items: [
      { id: 'pack-shop', label: 'Pack shop', to: '/next-vault', icon: Disc3, desc: 'Buy packs from the record: daily card, free pack and sparks', keywords: ['shop', 'store', 'buy', 'packs', 'record', 'daily', 'free pack'] },
      { id: 'collection', label: 'My cards', to: '/vault/collection', icon: Layers, desc: 'Your cards, foils and proofs', keywords: ['collection', 'binder', 'inventory', 'cards', 'proofs'] },
      { id: 'reveal', label: 'Open packs', to: '/vault/reveal', icon: Package, desc: 'Rip the packs you’ve earned', keywords: ['reveal', 'unbox', 'rip', 'pack', 'foil'] },
      { id: 'bonus-claw', label: 'Bonus claw', to: '/bonus-claw', icon: Gamepad2, desc: '99¢ a pull, and every pull wins a pack', keywords: ['claw', 'crane', 'bonus', 'pull', 'prize', 'arcade'] },
      { id: 'codex', label: 'Card list', to: '/vault/codex', icon: BookOpen, desc: 'Every card, and which ones you have', keywords: ['codex', 'registry', 'catalog', 'set', 'tracker'] },
      { id: 'forge', label: 'Forge', to: '/vault/forge', icon: Flame, desc: 'Fuse spare cards into better ones', keywords: ['forge', 'fusion', 'lab', 'upgrade', 'burn', 'catalyst'] },
      { id: 'finds', label: 'Vault finds', to: '/vault/finds', icon: Gem, desc: 'Hidden finds, odds and the pull simulator', keywords: ['odds', 'simulator', 'finds', 'pulls'] },
      { id: 'vault', label: 'Vault HQ', to: '/vault', icon: Home, desc: 'Today’s card and your vault’s stats', keywords: ['home', 'daily', 'card', 'claim', 'dashboard'] },
      { id: 'hero', label: 'On display', to: '/hero', icon: Image, desc: 'Today’s card as an exhibit', keywords: ['hero', 'museum', 'showcase', 'exhibit', 'art'] },
    ],
  },
  {
    id: 'you', label: 'You', accent: '#00E5FF', icon: User, home: '/profile',
    items: [
      { id: 'profile', label: 'Profile', to: '/profile', icon: User, desc: 'Your name, picture and achievements', keywords: ['identity', 'wallet', 'avatar', 'th3scr1b3', 'account'] },
      { id: 'rewards', label: 'Daily rewards', to: '/vault/claim', icon: Gift, desc: 'Streaks and bonus codes', keywords: ['claim', 'streak', 'redeem', 'crate', 'free', 'code'] },
      { id: 'shop', label: 'Get sparks', to: '/vault/earn', icon: Zap, desc: 'Spark bundles and cosmetics', keywords: ['earn', 'tokens', 'buy', 'store', 'bundles', 'market'] },
      { id: 'notifications', label: 'Messages', action: 'notifications', icon: Bell, desc: 'News and alerts', keywords: ['notifications', 'alerts', 'news', 'inbox', 'transmissions'] },
      { id: 'options', label: 'Sound and settings', action: 'options', icon: SlidersHorizontal, desc: 'Timing, volume, lanes and skins', keywords: ['settings', 'options', 'latency', 'audio', 'offset', 'volume', 'keys', 'calibration'] },
      { id: 'hdr', label: 'HDR display', action: 'hdr', icon: Monitor, desc: 'Brighter highlights on HDR screens', keywords: ['4k', 'hdr', 'graphics', 'display', 'shaders'] },
      { id: 'guide', label: 'Field guide', action: 'guide', icon: LifeBuoy, desc: 'How everything works', keywords: ['manual', 'help', 'how to'] },
      { id: 'legal', label: 'Terms and privacy', to: '/vault/legal', icon: FileText, desc: 'Terms, licenses and privacy policy', keywords: ['legal', 'terms', 'privacy', 'policy', 'license'] },
      { id: 'editor', label: 'Beatmap editor', to: '/admin/editor', icon: PenTool, desc: 'Custom note chart editor', devOnly: true },
      { id: 'card-designs', label: 'Card designs', to: '/admin/card-designs', icon: Image, desc: 'Foil design showcase', devOnly: true },
      { id: 'pitch-deck', label: 'Pitch deck', to: '/pitch-deck', icon: FileText, desc: 'Executive deck', devOnly: true },
    ],
  },
];

export const navItem = (id: string): NavItem => NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.id === id)!;

/** The rest of the th3scr1b3 sites, from th3scr1b3.art/ecosystem.json. */
export const SISTER_SITES = [
  { label: '365 Days', href: 'https://th3scr1b3.art/' },
  { label: 'Lyrics', href: 'https://lyrics.th3scr1b3.art' },
  { label: 'Articles', href: 'https://articles.th3scr1b3.art' },
  { label: 'Creative Engine', href: 'https://ce.th3scr1b3.art' },
];

export const isDevMode = (): boolean => {
  try {
    return import.meta.env.DEV || localStorage.getItem('th3vault_dev_mode') === 'true';
  } catch {
    return import.meta.env.DEV;
  }
};

export const visibleItems = (items: NavItem[]) => {
  const dev = isDevMode();
  return items.filter((i) => !i.devOnly || dev);
};

/** The player's hub: today's song, claim, streak and recent songs. */
export const HOME_PATH = '/home';

/** Fired by anything that wants the shell to open the field guide. */
export const OPEN_GUIDE_EVENT = 'pim:open-guide';
