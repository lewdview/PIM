/**
 * RecordShop.tsx: the shop, built around one record that is the player's own. Colour is what they own, a deeper
 * groove is a better run, and silence is what's left to get. Every pack lights up the songs it could add.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { Pause, Play as PlayIcon, Volume2 } from 'lucide-react';
import Card from '../../../components/Card';
import FoilPackFace from '../../../components/foil/FoilPackFace';
import { Gen1WeeklySong, useWeeklyLeads } from '../../../components/Gen1WeeklySong';
import { useDailyRewards, sparksForStreakDay } from '../../../hooks/useDailyRewards';
import { cardsLeft, gen0Stock, gen1Stock, packDay, toppersLeft, waxCardIds, type Minted } from '../../../lib/packStock';
import { currentWeeklySong, gen1Number, getGen1CoverUrl, getGen1Day } from '../../../lib/gen1';
import { gen0Item, type Gen0Item } from '../../../lib/gen0Shop';
import { MYTHICS, MYTHIC_ODDS } from '../../../lib/gen1Mythics';
import { FOIL_PRIZES } from '../../../lib/waxFoils';
import { getPackCoverFallback } from '../../../utils/cardVariants';
import { GEN1_LAUNCH, getTimeUntilNextDay } from '../../../utils/dayCalc';
import { PACK_CONFIGS, type Rarity } from '../../../utils/rarity';
import { useAuthStore } from '../../../store/useAuthStore';
import { useGlobalPlayer } from '../../../store/useGlobalPlayer';
import { useVaultStore } from '../../../store/useVaultStore';
import { weeklyVaultCard, type OwnedCard, type VaultCard } from '../../../services/vaultService';
import { packsForSale, withSparks, type PitPack } from '../clawPits';
import VinylRecord, { type Glow, type RecordHandle } from './VinylRecord';
import { LENGTHS, MONTHS, RARITY_INK, dateOf, daysIn, monthOf, ownedDays, usePlays, useSongs } from './recordData';
import './record.css';

const TIERS = ['common', 'uncommon', 'rare', 'legendary', 'mythic'] as const;
const cap = (r: string) => r[0].toUpperCase() + r.slice(1);
const n = (x: number) => x.toLocaleString();
const songs = (x: number) => `${n(x)} ${x === 1 ? 'song' : 'songs'}`;
const ago = (iso: string) => {
  const h = (Date.now() - Date.parse(iso)) / 36e5;
  return h < 1 ? 'just now' : h < 24 ? `${Math.floor(h)}h ago` : h < 48 ? 'yesterday' : h < 720 ? `${Math.floor(h / 24)} days ago` : new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
};

function waxPack(size: 'single' | 'box'): PitPack {
  const cfg = PACK_CONFIGS.wax, tier = cfg.tiers.find((t) => t.size === size)!;
  return {
    id: `wax:${size}`, category: 'wax', size, label: tier.label ?? cfg.label, description: cfg.description, icon: cfg.icon, accent: cfg.accent,
    gradient: cfg.gradient, cardCount: tier.cardCount, price: tier.price, priceValue: tier.priceValue, currency: 'usd',
    coverImage: (tier as { coverImage?: string }).coverImage ?? getPackCoverFallback('wax'),
  };
}

function Countdown() {
  const [left, setLeft] = useState(getTimeUntilNextDay());
  useEffect(() => { const t = setInterval(() => setLeft(getTimeUntilNextDay()), 1000); return () => clearInterval(t); }, []);
  const two = (x: number) => String(x).padStart(2, '0');
  return <time>{two(left.hours)}:{two(left.minutes)}:{two(left.seconds)}</time>;
}

function Odds({ rows }: { rows: { label: string; rates: number[] }[] }) {
  return (
    <div className="rec-odds">
      {rows.map(({ label, rates }) => (
        <div key={label}>
          <p>{label}</p>
          <div className="rec-oddsbar" aria-hidden>{TIERS.map((r, i) => rates[i] > 0 && <i key={r} style={{ flexGrow: rates[i], background: RARITY_INK[r] }} />)}</div>
          <ul>{TIERS.map((r, i) => rates[i] > 0 && <li key={r}><i style={{ background: RARITY_INK[r] }} />{cap(r)} {Number(rates[i].toFixed(1))}%</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

interface PackRow { id: string; name: string; from: string; art: ReactNode; adds: string; body: ReactNode; glow: Glow; buy: ReactNode }

export interface RecordShopProps {
  gen: 0 | 1; onGen: (gen: 0 | 1) => void; gen1Out: boolean;
  minted: Minted | null; stockFailed: boolean; busy: boolean;
  tokens: number; collection: OwnedCard[]; out: number; today: number;
  dailyCard: VaultCard | null; hasClaimed: boolean; claimedCount: number; songId: string | null; onClaim: () => void;
  freeTaken: boolean; onBuy: (pack: PitPack) => void; onPull: (day: number) => void; pullCost: number;
  onSparks: () => void; onMessage: (text: string) => void;
}

export default function RecordShop(p: RecordShopProps) {
  const { gen, gen1Out, minted, busy, tokens, collection, out, today, dailyCard } = p;
  const [, go] = useLocation();
  const user = useAuthStore((s) => s.user);
  const list = useSongs();
  const { plays, songs: played, failed } = usePlays(user?.id);
  const daily = useDailyRewards(today);
  const vinyl = useRef<RecordHandle>(null), page = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null);
  const [day, setDay] = useState(today);
  const [openPack, setOpenPack] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [art, setArt] = useState<'dark' | 'light'>('dark');
  const [charge, setCharge] = useState(0);

  const owned = useMemo(() => ownedDays(collection, gen ? 'gen-1' : 'gen-0'), [collection, gen]);
  const bombs = useMemo(() => ownedDays(collection, 'bombshell'), [collection]);
  // Gen 1 packs hold all 365 songs from the first night.
  const cutTo = gen ? 365 : out;
  const missing = useMemo(() => Array.from({ length: cutTo }, (_, i) => i + 1).filter((d) => !owned.has(d)), [cutTo, owned]);
  const have = cutTo - missing.length;
  const months = useMemo(() => MONTHS.map((name, m) => {
    const days = daysIn(m).filter((d) => d <= cutTo);
    return { name, m, total: days.length, days, left: days.filter((d) => !owned.has(d)) };
  }), [cutTo, owned]);
  const closest = useMemo(() => months.filter((x) => x.left.length && x.left.length < x.total && x.total === LENGTHS[x.m]).sort((a, b) => a.left.length - b.left.length)[0] ?? null, [months]);

  // ── The song under the needle ──
  const song = list.get(day), rarity = owned.get(day), runs = played.get(day), isOut = day <= out;
  const cover = (d: number) => (gen && getGen1CoverUrl(d, owned.get(d))) || list.get(d)?.coverUrl || '';
  const [settled, setSettled] = useState(day);
  useEffect(() => { const t = setTimeout(() => setSettled(day), 160); return () => clearTimeout(t); }, [day]);
  const track = useGlobalPlayer((s) => s.currentTrack), playing = useGlobalPlayer((s) => s.isPlaying), progress = useGlobalPlayer((s) => s.progress);
  const here = !!song && track?.day === day && track?.audioUrl === song.audioUrl;
  const listen = () => {
    if (!song) return;
    if (here) { useGlobalPlayer.getState().toggle(); return; }
    useGlobalPlayer.getState().play({ id: song.id, title: song.title, audioUrl: song.audioUrl, coverUrl: song.coverUrl, day, rarity: rarity ?? 'common', isDailyClaim: true, maxDuration: rarity ? 0 : 30 });
  };
  const status = !isOut && !gen ? 'Not out yet'
    : [rarity ? `You own the ${cap(rarity)}` : 'You don’t have this one', runs && `best run ${Number(runs.best.toFixed(1))}%`].filter(Boolean).join(', ');
  const drop = useCallback((d: number) => {
    vinyl.current?.goTo(d);
    if (matchMedia('(max-width: 999px)').matches) page.current?.querySelector('.rec-stage')?.scrollIntoView({ block: 'nearest' });
  }, []);

  // ── Sparks: strike them by scratching, or take them with the button ──
  const { streak, claimStreak, busy: dailyBusy } = daily;
  const canStrike = !!streak?.canClaim && dailyBusy !== 'streak';
  const strikeRef = useRef({ canStrike, charge: 0, claimStreak }); strikeRef.current.canStrike = canStrike; strikeRef.current.claimStreak = claimStreak;
  const onScratch = useCallback((turns: number) => {
    const k = strikeRef.current; if (!k.canStrike || k.charge >= 1) return;
    k.charge = Math.min(1, k.charge + turns / 1.2); setCharge(k.charge);
    if (k.charge >= 1) k.claimStreak();
  }, []);
  const tried = useRef(false);
  const say = p.onMessage;
  useEffect(() => {
    if (dailyBusy === 'streak') { tried.current = true; return; }
    if (!tried.current || !streak) return;
    tried.current = false; strikeRef.current.charge = 0; setCharge(0);
    say(streak.canClaim ? 'Couldn’t grab today’s sparks. Try again.' : `Sparks grabbed. Day ${streak.streak} in a row.`);
  }, [dailyBusy, streak, say]);

  // The title is drawn thin when the record is flying and settles wide.
  const onSpeed = useCallback((v: number) => { title.current?.style.setProperty('--wide', String(Math.round(150 - Math.min(1, v / 9) * 100))); }, []);

  const etching = useMemo(() => {
    if (!plays?.length) return 'th3scr1b3    365 days of light and dark    play a song and it gets scratched in here    ';
    const seen = new Set<number>();
    return plays.filter((x) => !seen.has(x.day) && seen.add(x.day)).slice(0, 14).map((x) => `${list.get(x.day)?.title ?? dateOf(x.day)} ${Math.round(x.accuracy)}%`).join('     ') + '     ';
  }, [plays, list]);

  // ── Packs ──
  const stock0 = useMemo(() => (minted ? gen0Stock(minted) : null), [minted]);
  const wday = Math.max(1, packDay()), waxOpen = packDay() > 0;
  const stock1 = useMemo(() => (minted ? gen1Stock(minted, wday) : null), [minted, wday]);
  const toppers = useMemo(() => (minted ? toppersLeft(minted, wday) : null), [minted, wday]);
  const opens = new Date(GEN1_LAUNCH).toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  const rows: PackRow[] = useMemo(() => {
    const cash = (pack: PitPack) => <button key={pack.id} type="button" className="rec-btn" disabled={busy} onClick={() => p.onBuy(pack)}><b>{pack.price}</b> {pack.cardCount} cards</button>;
    const spark = (pack: PitPack) => <button key={`${pack.id}-v`} type="button" className="rec-btn is-line" disabled={busy} onClick={() => p.onBuy(withSparks(pack))}><b>{pack.sparks} V⚡</b> {pack.cardCount} cards</button>;
    const buttons = (i: Gen0Item) => <>{i.sizes.map(cash)}{i.sizes.filter((x) => x.sparks).map(spark)}</>;
    const face = (i: Gen0Item, coverUrl?: string) => <FoilPackFace accent={i.pack.accent} label={i.name} coverUrl={coverUrl ?? i.pack.coverImage} category={i.category} fullArt={i.category === 'bombshell'} cardCount={i.pack.cardCount} interactive hideStickers />;
    const pct = (x: number) => Math.round((x / Math.max(1, cutTo)) * 100);
    if (gen === 0) {
      const all = Array.from({ length: out }, (_, i) => i + 1);
      const completer = gen0Item('completer'), foil = gen0Item('foil'), elite = gen0Item('elite'), bomb = gen0Item('bombshell', art);
      const upgrade = all.filter((d) => !['legendary', 'mythic'].includes(owned.get(d) ?? ''));
      const newBombs = all.filter((d) => !bombs.has(d));
      const bigLeft = stock0 ? stock0.legendary.left + stock0.mythic.left : null;
      const from = (i: Gen0Item) => `${i.pack.price} for ${i.pack.cardCount}`;
      return [
        { id: 'completer', name: completer.name, from: from(completer), art: face(completer, missing.length ? getPackCoverFallback(missing[0]) : undefined), glow: { days: new Set(missing), ink: '#ffffff' },
          adds: missing.length ? 'Every card is a song you’re missing.' : 'You own every song. Nothing left to fill!',
          body: <><p>Never the same song twice. If you’re missing fewer than three, the spare cards are Rare or better.</p><Odds rows={[{ label: 'Each card', rates: completer.rates }]} /></>,
          buy: missing.length ? buttons(completer) : <p>Your Gen 0 set is complete.</p> },
        { id: 'foil', name: foil.name, from: from(foil), art: face(foil), glow: { days: new Set(missing), ink: '#8fe9ff' },
          adds: missing.length ? `About ${pct(missing.length)}% of its cards would be new to you.` : 'You own every song, so these would be extra copies.',
          body: <><p>Any song that’s out. The cheapest way to start.</p><Odds rows={[{ label: 'Each card', rates: foil.rates }]} /></>, buy: buttons(foil) },
        { id: 'elite', name: elite.name, from: from(elite), art: face(elite), glow: { days: new Set(upgrade), ink: '#ffb400' },
          adds: `A Legendary or Mythic in every pack. You have ${songs(upgrade.length)} without one.`,
          body: <><p>The other two cards are Rare or better, and each Mythic is a one of one.{stock0 && ` ${n(stock0.mythic.left)} Mythics and ${n(stock0.legendary.left)} Legendaries are left.`}</p><Odds rows={[{ label: 'First card', rates: elite.hitRates! }, { label: 'Other two', rates: elite.rates }]} /></>,
          buy: bigLeft === 0 ? <p>Sold out. Every Legendary and Mythic is gone.</p> : buttons(elite) },
        { id: 'bombshell', name: bomb.name, from: from(bomb), art: face(bomb), glow: { days: new Set(newBombs), ink: '#ff5fb4' },
          adds: `The same songs in Bombshell art. You have ${n(bombs.size)} so far.`,
          body: <><p>Bombshells are their own set, so they don’t fill in the record. <button type="button" className="rec-text" onClick={() => setArt(art === 'dark' ? 'light' : 'dark')}>Show the {art === 'dark' ? 'light' : 'dark'} pack</button></p><Odds rows={[{ label: 'Each card', rates: bomb.rates }]} /></>, buy: buttons(bomb) },
      ];
    }
    const wax = waxPack('single'), box = waxPack('box'), total = stock1 ? cardsLeft(stock1) : 0, packs = Math.floor(total / 5);
    const boxes = toppers ? Math.min(toppers.reduce((x, t) => x + t.left, 0), Math.floor(total / 120)) : 0;
    const rates = stock1 && total ? [...TIERS.slice(0, 4).map((r) => (stock1[r].left / total) * 100), 0] : null;
    const firsts = Object.values(MYTHICS).filter((m) => m.numbered && Date.parse(m.opens) <= Math.max(Date.now(), GEN1_LAUNCH)).map((m) => m.title).join(' and ');
    const glow = { days: new Set(missing), ink: '#ffe11c' };
    const sale = (pack: PitPack, left: number, soldOut: string) => !waxOpen ? <p><b>Opens {opens}.</b></p>
      : stock1 && left < 1 ? <p>{soldOut}</p> : <button type="button" className="rec-btn" disabled={busy || !stock1} onClick={() => p.onBuy(pack)}><b>{pack.price}</b> {pack.size === 'box' ? 'Whole box' : `${pack.cardCount} cards`}</button>;
    return [
      { id: 'wax', name: 'Wax pack', from: `${wax.price} for ${wax.cardCount}`, art: <img src={wax.coverImage} alt="" width={750} height={1050} />, glow,
        adds: missing.length === 365 ? 'Five random cards from all 365 songs, and every one is new to you.' : `Five random cards. About ${pct(missing.length)}% would be new to you.`,
        body: <>
          <p>Each week’s new song joins on its Friday. {stock1 && <>{n(packs)} packs left.</>}</p>
          {rates && <Odds rows={[{ label: 'Each card, from what’s left', rates }]} />}
          <p>{MYTHIC_ODDS.pack} packs has a Mythic in place of its lowest card, while any are left. {firsts} {waxOpen ? 'are out now' : 'come first'}. Packs you buy hold Wax Reflectors, ten of each song. Packs you win hold the Free Pack finish, 25 of each.</p>
          <p>Every Legendary comes with a foil stick to rub, and every stick wins: {Object.values(FOIL_PRIZES).map((x) => `${x.name} ${x.chance}%`).join(', ')}.</p>
          <p>Every number is a real copy. When a song’s run is gone, it isn’t printed again.</p>
        </>, buy: sale(wax, packs, 'Sold out.') },
      { id: 'box', name: 'Hobby box', from: `${box.price} for 24 packs`, art: <img src="/data/gen1/hobby-box.webp" alt="" className="is-box" />, glow,
        adds: '24 wax packs and a Box Topper: a new song, up to four weeks early.',
        body: <>
          <p>Only ten Toppers are made for each song, and yours plays right away. {MYTHIC_ODDS.box} boxes also has a Hobby Gold Mythic while any are left, five of each song and found nowhere else. {toppers && <>{n(boxes)} boxes left.</>}</p>
          {!!toppers?.length && <ul className="rec-toppers">{toppers.map((t) => <li key={t.id}><Card card={weeklyVaultCard(t.id, 'legendary')!} interactive={false} /><p>Week {t.week}, {t.left} of 10 left</p></li>)}</ul>}
        </>, buy: sale(box, boxes, 'Sold out until the next new song.') },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gen, art, owned, bombs, missing, stock0, stock1, toppers, busy, tokens, out, cutTo, waxOpen, opens, p.onBuy]);

  const asked = typeof window !== 'undefined' ? window.location.hash.slice(1) : '';
  const best = rows.some((r) => r.id === asked) ? asked : gen === 0 && owned.size < 120 ? 'foil' : rows[0].id;
  const active = rows.find((r) => r.id === (openPack ?? best)) ?? rows[0];
  // The record parks right under the site's nav bar, whatever height that is.
  useEffect(() => {
    const fit = () => page.current?.style.setProperty('--rec-nav', `${Math.max(0, Math.round(page.current.getBoundingClientRect().top + window.scrollY))}px`);
    fit(); window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit);
  }, []);
  const packsEl = useRef<HTMLElement>(null);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setPreviewing(e.isIntersecting), { rootMargin: '-35% 0px -35% 0px' });
    if (packsEl.current) io.observe(packsEl.current);
    if (asked && packsEl.current) packsEl.current.scrollIntoView();
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const freePack = packsForSale('free')[0];
  const grabs = [p.hasClaimed, p.freeTaken, !!streak && !streak.canClaim].filter(Boolean).length;
  const recent = useMemo(() => { const seen = new Set<number>(); return (plays ?? []).filter((x) => !seen.has(x.day) && seen.add(x.day)).slice(0, 6); }, [plays]);
  const flip = (g: 0 | 1) => { if (g !== gen) { setOpenPack(null); p.onGen(g); } };
  const weekly = gen === 1 && currentWeeklySong() ? <Gen1WeeklySong /> : null;
  const weeklyLeads = useWeeklyLeads() && gen === 1;
  const bSide = weeklyLeads && gen1Number(today)?.side === 'b';

  return (
    <div className="rec" data-gen={gen} data-player={track ? '' : undefined} ref={page}>
      <div className="rec-field" key={gen} aria-hidden />
      <div className="rec-stage">
        <div className="rec-flip" key={gen}>
          <VinylRecord ref={vinyl} gen={gen} owned={owned} plays={played} out={cutTo} day={day} etching={etching} glow={previewing ? active.glow : null}
            label={`${song?.title ?? 'Song'}, ${dateOf(day)}. ${status}.`} progress={here && playing ? progress : null} sparks={canStrike}
            onDay={setDay} onScratch={onScratch} onSpeed={onSpeed} />
        </div>
        <section className="rec-now" aria-label="Song under the needle">
          <span className="rec-cover">{(isOut || !!gen) && cover(settled) && <img key={settled} src={cover(settled)} alt="" data-silent={!owned.has(settled) || undefined} />}</span>
          <div className="rec-nowtext">
            <h2>{isOut || gen ? song?.title ?? dateOf(day) : dateOf(day)}</h2>
            <p>{isOut || gen ? `${dateOf(day)}. ${status}` : 'Not out yet'}</p>
          </div>
          <div className="rec-nowact">
            {song && isOut && <button type="button" className="rec-round" onClick={listen} aria-label={here && playing ? 'Pause' : rarity ? `Listen to ${song.title}` : `Hear 30 seconds of ${song.title}`}>{here && playing ? <Pause size={20} /> : <Volume2 size={20} />}</button>}
            {!isOut && !gen ? null
              : day === today && !p.hasClaimed && !rarity && (gen === 1) === gen1Out ? <button type="button" className="rec-btn" onClick={p.onClaim} disabled={!dailyCard}>Claim it free</button>
              : rarity ? <button type="button" className="rec-btn" onClick={() => go(`/play/card-${day}`)}><PlayIcon size={17} /> Play</button>
              : gen ? <button type="button" className="rec-btn" onClick={() => packsEl.current?.scrollIntoView({ behavior: 'smooth' })}>See wax packs</button>
              : <button type="button" className="rec-btn" disabled={busy} onClick={() => p.onPull(day)}>Pull it, {p.pullCost} V⚡</button>}
          </div>
        </section>
      </div>

      <div className="rec-col">
        <header className="rec-head">
          <nav aria-label="Shop">
            <button type="button" onClick={p.onSparks}>{n(tokens)} V⚡</button>
            <button type="button" onClick={() => go('/bonus-claw')}>Bonus claw</button>
            <button type="button" onClick={() => go(gen ? '/story' : '/campaign')}>{gen ? 'This week’s story' : 'Campaign'}</button>
          </nav>
          <h1 ref={title}><span>Your</span><span>record</span></h1>
          <p>Every song has a groove. Color means you own the card. The deeper the wobble, the better you’ve played it. Spin it to find a song.</p>
          <div className="rec-sides" role="group" aria-label="Side">
            <button type="button" aria-pressed={gen === 0} onClick={() => flip(0)}>Gen 0</button>
            <button type="button" aria-pressed={gen === 1} onClick={() => flip(1)}>Gen 1</button>
          </div>
        </header>

        {weeklyLeads && weekly}

        <section className="rec-today" aria-labelledby="today-h">
          <h2 id="today-h">{grabs === 3 ? 'All three grabbed' : 'Grab today’s three'}</h2>
          <p>{grabs === 3 ? 'Three more in ' : 'All free. They change in '}<Countdown /></p>
          <div className="rec-three">
            <article data-done={p.hasClaimed || undefined}>
              <div className="rec-grab is-card">{dailyCard ? <Card card={{ ...dailyCard, ...(gen1Out ? { rarity: 'uncommon' as Rarity } : {}), claimedCount: p.claimedCount }} interactive={false} showAudio={false} isDailyOrigin={false} onInfo={() => go(`/day/${dailyCard.day}`)} /> : <span className="rec-wait" />}</div>
              <h3>{bSide ? 'The B-side' : 'The card'}</h3>
              <p>{dailyCard ? `Today’s song, ${dailyCard.title}.` : 'Loading today’s song…'}{!gen1Out && ` ${p.claimedCount} of 100 claimed.`}</p>
              {p.hasClaimed ? <button type="button" className="rec-btn is-line" onClick={() => go(p.songId ? `/play/${p.songId}` : '/arcade')}>Play it</button>
                : <button type="button" className="rec-btn" disabled={!dailyCard || busy} onClick={p.onClaim}>Claim card</button>}
            </article>
            <article data-done={p.freeTaken || undefined}>
              <div className="rec-grab is-pack"><FoilPackFace accent="#ffffff" label="Free pack" coverUrl={getPackCoverFallback(today)} category="free" cardCount={1} interactive={!p.freeTaken} hideStickers /></div>
              <h3>The pack</h3>
              <p>One random Gen 0 card, on the house.</p>
              <button type="button" className={`rec-btn${p.freeTaken ? ' is-line' : ''}`} disabled={busy || p.freeTaken} onClick={() => p.onBuy(freePack)}>{p.freeTaken ? 'Opened' : 'Open pack'}</button>
            </article>
            <article data-done={(!!streak && !streak.canClaim) || undefined}>
              <div className="rec-grab is-spark"><SparkMeter charge={streak && !streak.canClaim ? 1 : charge} amount={streak ? (streak.canClaim ? streak.reward + streak.milestoneBonus : sparksForStreakDay(streak.streak + 1)) : sparksForStreakDay(1)} /></div>
              <h3>The sparks</h3>
              <p>{!streak ? 'Come back every day and the pile grows.' : streak.canClaim ? 'Scratch the record until it catches, or just take them.' : `Day ${streak.streak} in a row. Tomorrow pays ${sparksForStreakDay(streak.streak + 1)} V⚡.`}</p>
              <button type="button" className={`rec-btn${streak && !streak.canClaim ? ' is-line' : ''}`} disabled={(!!streak && !streak.canClaim) || dailyBusy === 'streak'} onClick={() => (user ? claimStreak() : useAuthStore.getState().setShowAuthModal(true))}>{dailyBusy === 'streak' ? 'Grabbing…' : streak && !streak.canClaim ? 'Grabbed' : 'Grab sparks'}</button>
            </article>
          </div>
        </section>

        {!weeklyLeads && weekly}

        <section className="rec-left" aria-labelledby="left-h">
          <h2 id="left-h">{missing.length ? `${n(missing.length)} still to get` : 'Every song is yours'}</h2>
          <p>{have ? `You own ${n(have)} of ${n(cutTo)}.` : gen && !waxOpen ? `Gen 1 opens ${opens}.` : 'Your first card starts the record.'}{closest && ` ${closest.name} is closest, with ${songs(closest.left.length)} to go.`}</p>
          {closest && (
            <ul className="rec-next">
              {closest.left.slice(0, 5).map((d) => <li key={d}><button type="button" onClick={() => drop(d)}><img src={cover(d)} alt="" loading="lazy" /><span>{list.get(d)?.title ?? dateOf(d)}</span></button></li>)}
            </ul>
          )}
          <ul className="rec-months">
            {months.map((x) => (
              <li key={x.name}><button type="button" disabled={!x.total} onClick={() => drop(x.left[0] ?? x.days[0])} aria-label={`${x.name}, ${x.total - x.left.length} of ${x.total}. ${x.left.length ? 'Go to the first one you’re missing' : 'Complete'}`}>
                <b>{x.name}</b><span className="rec-ticks" aria-hidden>{daysIn(x.m).map((d) => <i key={d} style={owned.has(d) ? { background: RARITY_INK[owned.get(d)!] } : undefined} data-out={d > cutTo || undefined} />)}</span><span>{x.total && !x.left.length ? 'Full' : `${x.total - x.left.length}/${LENGTHS[x.m]}`}</span>
              </button></li>
            ))}
          </ul>
        </section>

        <section className="rec-packs" aria-labelledby="packs-h" ref={packsEl}>
          <h2 id="packs-h">Fill the silence</h2>
          <p>Open a pack below and the record lights up with what it could add.</p>
          {p.stockFailed && !minted && <p role="alert">Couldn’t load how many cards are left. Reload to try again.</p>}
          <ul>
            {rows.map((r) => {
              const on = r === active;
              return (
                <li key={r.id} id={r.id} data-on={on || undefined}>
                  <h3><button type="button" aria-expanded={on} aria-controls={`${r.id}-body`} onClick={() => setOpenPack(r.id)}><span>{r.name}</span><small>{r.from}</small></button></h3>
                  {on && (
                    <div className="rec-pack" id={`${r.id}-body`}>
                      <div className="rec-packart">{r.art}</div>
                      <div className="rec-packinfo"><p className="rec-adds">{r.adds}</p><div className="rec-buy">{r.buy}</div>{r.body}</div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {gen === 0 && stock0 && <p className="rec-note">{n(cardsLeft(stock0))} Gen 0 cards are left, and all four packs draw from them. Open 25 cards in a row with nothing Rare and the next one is Rare or better. When a rarity runs out, the next one down takes its place.</p>}
          {gen === 1 && <p className="rec-note">{n(waxCardIds(wday).length)} songs are in packs{waxOpen ? ' today' : ' on the first night'}.{getGen1Day() > 0 && ` Gen 1, day ${getGen1Day()}.`}</p>}
        </section>

        <section className="rec-played" aria-labelledby="played-h">
          <h2 id="played-h">What you’ve played</h2>
          {failed ? <p role="alert">Couldn’t load your plays. Reload to try again.</p>
            : !plays ? <p>Loading your plays…</p>
            : !recent.length ? <><p>Nothing yet. Finish a song and its groove gets deeper, and its name gets scratched into the middle of the record.</p><button type="button" className="rec-btn" onClick={() => go('/arcade')}>Pick a song</button></>
            : <>
              <p>{songs(played.size)} over {n(plays.length)}{plays.length === 1000 ? '+' : ''} {plays.length === 1 ? 'run' : 'runs'}. {(() => { const f = [...played.values()].filter((x) => x.best >= 100).length; return f ? `You’ve been perfect on ${n(f)}.` : 'No perfect run yet.'; })()}</p>
              <ul>
                {recent.map((x) => (
                  <li key={x.day}>
                    <button type="button" className="rec-run" onClick={() => drop(x.day)}><b style={{ '--deep': Math.max(0.12, (x.accuracy - 40) / 60) } as React.CSSProperties}>{Math.round(x.accuracy)}%</b><span><strong>{list.get(x.day)?.title ?? dateOf(x.day)}</strong><small>{ago(x.at)}{played.get(x.day)!.count > 1 && `, ${played.get(x.day)!.count} runs`}</small></span></button>
                    <button type="button" className="rec-round" onClick={() => go(`/play/card-${x.day}`)} aria-label={`Play ${list.get(x.day)?.title ?? dateOf(x.day)} again`}><PlayIcon size={18} /></button>
                  </li>
                ))}
              </ul>
            </>}
        </section>
      </div>
    </div>
  );
}

/** A flint that fills as the record is scratched. */
function SparkMeter({ charge, amount }: { charge: number; amount: number }) {
  return (
    <div className="rec-flint" style={{ '--charge': charge } as React.CSSProperties} data-lit={charge >= 1 || undefined}>
      <svg viewBox="0 0 200 270" aria-hidden>
        <defs><clipPath id="flint"><path d="M122 0 22 152h62L62 270 178 104h-66Z" /></clipPath></defs>
        <g clipPath="url(#flint)"><rect width="200" height="270" className="rec-flint-bg" /><rect width="200" height="270" className="rec-flint-fill" /></g>
      </svg>
      <b>+{amount}</b>
    </div>
  );
}
