/**
 * Gen1Dashboard.tsx: the first page of the admin. Launch, money, packs, Mythics, players and the next four weeks.
 * Numbers come from admin_gen1_dashboard() through vault-engine, and stock from the same counters the shop shows.
 */
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../services/supabaseClient';
import { usePackStock } from '../../hooks/usePackStock';
import { cardsLeft, gen0Stock, gen1Stock, packDay, toppersLeft } from '../../lib/packStock';
import { MYTHICS, MYTHIC_FINISHES, mythicStill, type MythicFinish } from '../../lib/gen1Mythics';
import { GEN1_LAUNCH } from '../../utils/dayCalc';
import { PACK_CONFIGS } from '../../utils/rarity';
import episodes from '../../data/gen1_episodes.json';
import './gen1Dashboard.css';

interface Sale { category: string; size: string; paid: number; pending: number; cents: number }
interface Day { day: string; runs: number; players: number; signups: number; claims: number; cents: number }
interface Data {
  at: string; sales: Sale[]; clawPaid: number;
  stuck: { operation_key: string; kind: string; category: string; size: string; started_at: string }[];
  mythics: { cardId: string; opensAt: string; numbered: boolean; dedicated: number; counters: Partial<Record<MythicFinish, number>> }[];
  gen1Cards: number; gen1Owners: number; foils: Record<string, number>;
  gifts: { sent: number; opened: number }; invites: { joined: number; played: number }; days: Day[];
}
type Episode = { week: number; newSong?: { title: string; audio?: string; bpm?: number; art?: { poster?: string } } };

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const FINISHES = (Object.keys(MYTHIC_FINISHES) as MythicFinish[]).filter((f) => f !== 'dedicated');
const CHARTS = [['cents', 'Sales'], ['players', 'Players'], ['runs', 'Songs played'], ['claims', 'Free cards claimed'], ['signups', 'Sign-ups']] as const;

function launchText(now: number) {
  const left = GEN1_LAUNCH - now;
  if (left <= 0) return `Day ${packDay(now)} of 365`;
  const h = Math.floor(left / 3_600_000);
  return `Opens in ${h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${Math.floor((left % 3_600_000) / 60_000)}m`}`;
}

function Bars({ days, field, label }: { days: Day[]; field: (typeof CHARTS)[number][0]; label: string }) {
  const max = Math.max(1, ...days.map((d) => d[field]));
  const show = (n: number) => (field === 'cents' ? usd(n) : n.toLocaleString());
  const name = (d: Day) => new Date(`${d.day.slice(0, 10)}T12:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric' });
  return (
    <figure>
      <figcaption>{label}<b>{show(days.at(-1)?.[field] ?? 0)}<small> today</small></b></figcaption>
      <div className="g1a-bars" role="img" aria-label={`${label}, last 14 days: ${days.map((d) => `${name(d)} ${show(d[field])}`).join(', ')}`}>
        {days.map((d) => <i key={d.day} title={`${name(d)}: ${show(d[field])}`} style={{ height: `${Math.max(2, (d[field] / max) * 100)}%` }} />)}
      </div>
      <p><span>{days[0] && name(days[0])}</span><span>{show(days.reduce((n, d) => n + d[field], 0))} in 14 days</span></p>
    </figure>
  );
}

export default function Gen1Dashboard({ passphrase }: { passphrase: string | null }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const { minted, refresh } = usePackStock();

  const load = useCallback(async () => {
    const { data: res, error: err } = await supabase.functions.invoke('vault-engine', { body: { action: 'getGen1Dashboard', payload: { passphrase } } });
    if (err || !res?.success) { setError('Couldn’t load the numbers. Sign in with your admin account and refresh.'); return; }
    setError(''); setData(res.data);
  }, [passphrase]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const day = Math.max(1, packDay(now));
  const wax = minted && cardsLeft(gen1Stock(minted, day));
  const boxes = minted && toppersLeft(minted, day).reduce((n, t) => n + t.left, 0);
  const gen0 = minted && gen0Stock(minted);
  const total = data ? data.sales.reduce((n, s) => n + s.cents, 0) + data.clawPaid * 99 : 0;
  const week = Math.floor((day - 1) / 7) + 1;
  const weeks = (episodes as Episode[]).filter((e) => e.week >= week && e.week < week + 4);
  const mythicsOpen = data?.mythics.filter((m) => Date.parse(m.opensAt) <= Math.max(now, GEN1_LAUNCH)) ?? [];

  return (
    <div className="g1a">
      <header>
        <h2>{launchText(now)}</h2>
        <button type="button" onClick={() => { void load(); refresh(); }}>Refresh</button>
      </header>
      {error && <p className="g1a-alert" role="alert">{error}</p>}
      {!!data?.stuck.length && (
        <div className="g1a-alert" role="alert">
          <b>{data.stuck.length} {data.stuck.length === 1 ? 'pack was' : 'packs were'} started and never delivered.</b>
          <ul>{data.stuck.map((s) => <li key={s.operation_key}>{s.kind} {s.category} {s.size}, {new Date(s.started_at).toLocaleString()} <code>{s.operation_key}</code></li>)}</ul>
        </div>
      )}

      <section className="g1a-top" aria-label="Totals">
        <p><b>{data ? usd(total) : '…'}</b>sold since orders were first saved</p>
        <p><b>{wax === null ? '…' : Math.floor(wax / 5).toLocaleString()}</b>wax packs left</p>
        <p><b>{boxes === null ? '…' : boxes}</b>hobby boxes left</p>
        <p><b>{data ? data.gen1Cards.toLocaleString() : '…'}</b>Gen 1 cards owned by {data?.gen1Owners ?? '…'} players</p>
      </section>

      {data && <section aria-labelledby="g1a-days"><h3 id="g1a-days">Last 14 days</h3><div className="g1a-charts">{CHARTS.map(([f, l]) => <Bars key={f} days={data.days} field={f} label={l} />)}</div></section>}

      <section aria-labelledby="g1a-weeks">
        <h3 id="g1a-weeks">Next four weeks</h3>
        <div className="g1a-scroll"><table>
          <thead><tr><th>Week</th><th>New song</th><th>Song file</th><th>Speed</th><th>Mythics</th></tr></thead>
          <tbody>{weeks.map((e) => {
            const from = GEN1_LAUNCH + (e.week - 1) * 7 * 86_400_000;
            const mythics = Object.values(MYTHICS).filter((m) => Date.parse(m.opens) >= from && Date.parse(m.opens) < from + 7 * 86_400_000).length;
            return (
              <tr key={e.week}>
                <th scope="row">{e.week}<small>{new Date(from).toLocaleDateString([], { month: 'short', day: 'numeric' })}</small></th>
                <td>{e.newSong?.title ?? <em>Not picked</em>}</td>
                <td>{e.newSong?.audio ? 'Ready' : <em>Missing</em>}</td>
                <td>{e.newSong?.bpm ? `${e.newSong.bpm} BPM` : <em>Missing</em>}</td>
                <td>{mythics >= 3 ? '3 of 3' : <em>{mythics} of 3</em>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </section>

      <section aria-labelledby="g1a-mythics">
        <h3 id="g1a-mythics">Mythics found</h3>
        <ul className="g1a-mythics">{mythicsOpen.map((m) => (
          <li key={m.cardId}>
            <img src={mythicStill(m.cardId) ?? ''} alt="" loading="lazy" />
            <div>
              <b>{MYTHICS[m.cardId]?.title ?? m.cardId}</b>
              <dl>
                {m.numbered && FINISHES.map((f) => { const { name, from, run } = MYTHIC_FINISHES[f]; return <div key={f}><dt>{name}</dt><dd>{Math.max(0, (m.counters[f] ?? from) - from)} of {run}</dd></div>; })}
                {MYTHICS[m.cardId]?.dedicated && <div><dt>Dedicated</dt><dd>{m.dedicated} earned</dd></div>}
              </dl>
            </div>
          </li>
        ))}</ul>
      </section>

      <section aria-labelledby="g1a-sales">
        <h3 id="g1a-sales">Sales by pack</h3>
        <div className="g1a-scroll"><table>
          <thead><tr><th>Pack</th><th>Paid</th><th>Left at checkout</th><th>Total</th></tr></thead>
          <tbody>
            {data?.sales.map((s) => (
              <tr key={`${s.category}${s.size}`}><th scope="row">{PACK_CONFIGS[s.category as keyof typeof PACK_CONFIGS]?.tiers.find((t) => t.size === s.size)?.label ?? PACK_CONFIGS[s.category as keyof typeof PACK_CONFIGS]?.label ?? s.category} <small>{s.size}</small></th><td>{s.paid}</td><td>{s.pending}</td><td>{usd(s.cents)}</td></tr>
            ))}
            {data && <tr><th scope="row">Claw pulls</th><td>{data.clawPaid}</td><td>–</td><td>{usd(data.clawPaid * 99)}</td></tr>}
          </tbody>
        </table></div>
      </section>

      {data && (
        <section aria-labelledby="g1a-more">
          <h3 id="g1a-more">Sharing and Gen 0</h3>
          <dl className="g1a-facts">
            <div><dt>Friend packs opened</dt><dd>{data.gifts.opened} of {data.gifts.sent} sent</dd></div>
            <div><dt>Invited friends who played</dt><dd>{data.invites.played} of {data.invites.joined} joined</dd></div>
            <div><dt>Foil sticks rubbed</dt><dd>{Object.values(data.foils).reduce((a, b) => a + b, 0)}</dd></div>
            <div><dt>Gen 0 Mythics left</dt><dd>{gen0 ? gen0.mythic.left : '…'}</dd></div>
            <div><dt>Gen 0 Legendaries left</dt><dd>{gen0 ? gen0.legendary.left.toLocaleString() : '…'}</dd></div>
          </dl>
          <p className="g1a-note">Updated {new Date(data.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Days turn over at 5 PM Tucson time.</p>
        </section>
      )}
    </div>
  );
}
