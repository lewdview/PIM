/**
 * StoryPage.tsx: Gen 1's mode. Each week is an episode laid out like a comic page: Friday's new song opens it, the weekend
 * sits to the side, and Monday to Thursday carry the story. A panel opens on its day, and playing its song colors it in.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useVaultStore } from '../../store/useVaultStore';
import { getHighScore, getMedalForSong } from '../../game/progress';
import { audioManager } from '../../game/audio';
import { ACTS, WEEK_COUNT, actOf, getStoryWeek, opensText, storySongs, storyWeekNow, weekDate, type StorySong } from '../../lib/gen1Story';
import PoemStarter from '../../components/PoemStarter';
import { useSongs } from '../vaultShop/record/recordData';
import './story.css';

const played = (s: StorySong) => getHighScore(s.route) > 0 || !!getMedalForSong(s.route);
const shortDate = (d: Date) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });
/** Titles with a long word are set narrower, so the word always fits on a phone. */
const width = (t: string) => { const n = Math.max(...t.split(' ').map((x) => x.length)); return n <= 6 ? 150 : n <= 8 ? 112 : n <= 10 ? 86 : 70; };

function Panel({ s, week }: { s: StorySong; week: number }) {
  const done = s.open && played(s);
  const go = () => {
    audioManager.playSfx('tap_nav', 0.2);
    // Results and the way out of the song come back to this episode.
    try { sessionStorage.setItem(`game_origin_${s.route}`, `story/${week}`); } catch { /* the back button still works */ }
  };
  const inside = (
    <>
      {s.open && s.cover && <img src={s.cover} alt="" loading={s.slot ? 'lazy' : 'eager'} />}
      <div className="st-text">
        <small>{[s.open && s.day, s.slot === 0 && s.song === null && 'New song', s.weekend && 'Extra'].filter(Boolean).join('. ')}</small>
        <h3>{s.open ? s.title ?? `Day ${s.song}` : s.day}</h3>
        {!s.open && <span>Opens {shortDate(new Date(weekDate(week).getTime() + s.slot * 86_400_000))}</span>}
        {s.open && <b>{done ? 'Play again' : 'Play'}</b>}
      </div>
    </>
  );
  return (
    <li className="st-panel" data-slot={s.slot} data-open={s.open || undefined} data-done={done || undefined}>
      {s.open ? <Link href={`/play/${s.route}`} onClick={go} aria-label={`Play ${s.title}, ${s.day}${done ? ', played' : ''}`}>{inside}</Link> : <div>{inside}</div>}
    </li>
  );
}

export default function StoryPage() {
  const params = useParams<{ week?: string }>();
  const [, setLocation] = useLocation();
  const now = storyWeekNow();
  const asked = Number(params.week);
  const week = asked >= 1 && asked <= now ? asked : Math.max(1, now);
  const list = useSongs();
  // Scores load with the vault; read them again when it lands.
  useVaultStore((s) => s.highScores); useVaultStore((s) => s.medals);

  const titles = useMemo(() => new Map([...list].map(([d, c]) => [d, c.title])), [list]);
  const { songs, flip } = useMemo(() => storySongs(week, titles), [week, titles, now]);
  const w = getStoryWeek(week)!, act = actOf(week);
  const story = songs.filter((s) => !s.weekend);
  const done = story.filter((s) => s.open && played(s)).length;
  const next = story.find((s) => s.open && !played(s));

  const shelf = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = shelf.current, me = box?.querySelector<HTMLElement>('[aria-current]');
    if (box && me) box.scrollLeft = me.offsetLeft - box.clientWidth / 2 + me.clientWidth / 2;
  }, [week]);

  const start = (s: StorySong) => {
    try { sessionStorage.setItem(`game_origin_${s.route}`, `story/${week}`); } catch { /* the back button still works */ }
    setLocation(`/play/${s.route}`);
  };

  return (
    <div className="st" key={week}>
      <header className="st-head">
        <div>
          <p>Week {week}, {shortDate(weekDate(week))}. Act {act.act}, {act.title}.</p>
          <h1 style={{ fontVariationSettings: `'wdth' ${width(w.title)}, 'wght' 900` }}>{w.title}</h1>
        </div>
        <div className="st-intro">
          <p className="st-beat">{w.beat}</p>
          {w.warning && <p className="st-warn" role="note"><b>Before you play:</b> {w.warning}</p>}
          {!now ? <p className="st-open">Opens {opensText()}.</p> : (
            <>
              <p>{done === story.length ? 'You’ve played the whole episode.' : done ? `${done} of ${story.length} story songs played.` : 'Five songs tell this episode.'}</p>
              {next && <button type="button" className="st-btn" onClick={() => start(next)}>{done ? 'Continue with' : 'Start with'} {next.title ?? 'the first song'}</button>}
            </>
          )}
        </div>
      </header>

      <ol className="st-page" aria-label={`Week ${week}, ${w.title}`}>
        {songs.map((s) => <Panel key={s.slot} s={s} week={week} />)}
      </ol>
      {flip?.open && flip.title && <p className="st-flip">On the other side of Friday’s song: <Link href={`/play/${flip.route}`}>{flip.title}</Link>, from the 365.</p>}

      {now > 0 && <div className="st-poem"><PoemStarter title="Make a poem from this week" days={songs.filter((s) => s.open && !s.weekend && s.song).map((s) => s.song!).reverse()} /></div>}

      <section className="st-year" aria-labelledby="st-year-h">
        <h2 id="st-year-h">The year</h2>
        <p>A new episode opens every Friday. Monday to Thursday carry the story, one song a day. Weekends are for covers, collabs and songs from the 365.</p>
        <div className="st-shelf" ref={shelf}>
          {ACTS.map((a) => {
            const reached = Math.max(1, now) >= a.from;
            return (
              <div key={a.act}>
                <h3>Act {a.act}{reached && `, ${a.title}`}</h3>
                <ol>
                  {Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i).map((n) => {
                    const out = n <= now, soon = n === now + 1;
                    const label = out || soon || (!now && n === 1) ? getStoryWeek(n)!.title : shortDate(weekDate(n));
                    return (
                      <li key={n} data-out={out || undefined} data-soon={soon || undefined}>
                        {out ? <Link href={`/story/${n}`} aria-current={n === week ? 'page' : undefined} aria-label={`Week ${n}, ${label}`}><b>{n}</b><span>{label}</span></Link>
                          : <div aria-label={`Week ${n}, opens ${shortDate(weekDate(n))}`} role="img"><b>{n}</b><span>{label}</span></div>}
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </div>
        <p className="st-more">{WEEK_COUNT} weeks, four acts. Looking for the twelve monthly chapters? <Link href="/campaign">Play the Gen 0 campaign</Link>.</p>
      </section>
    </div>
  );
}
