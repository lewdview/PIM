/**
 * PoemPage.tsx: the poem maker. It opens on a lyric with the words other songs also sing underlined. Tap one and the next
 * line comes from another song, at the moment it sings that word, with a thread drawn between the two. The poem can be
 * played back line by line in the songs' own voices, sent as a link, or left for any of its songs.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useSearch } from 'wouter';
import { Copy, Pause, Play, RotateCcw, Share2, Shuffle, Undo2, Volume2 } from 'lucide-react';
import { audioManager } from '../../game/audio';
import { followWord, hookOf, lineText, linksIn, loadLyrics, openingLine, poemCode, readPoem, startLine, type ChainLink, type Lyrics } from '../../game/wordChain';
import { useGlobalPlayer } from '../../store/useGlobalPlayer';
import { getCurrentDay } from '../../utils/dayCalc';
import './poem.css';

const SNIPPET_MAX = 9;
const calm = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** Every song has its own letter width and margin, so a poem gets its shape from the songs in it. */
const seeded = (n: number) => { const x = Math.sin(n * 78.233) * 43758.5453; return x - Math.floor(x); };

export default function PoemPage() {
  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [poem, setPoem] = useState<ChainLink[]>([]);
  const [playing, setPlaying] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState('');
  const data = lyrics?.data;

  // ── Sound: one audio element for the whole page, so phones keep letting it play after the first tap. ──
  const audio = useRef<HTMLAudioElement | null>(null);
  const run = useRef(0);
  const stop = useCallback(() => { run.current++; audio.current?.pause(); setPlaying(null); setReading(false); }, []);
  useEffect(() => () => { run.current++; if (audio.current) { audio.current.pause(); audio.current.src = ''; } }, []);

  /** Play one line, from where it's sung to where the next one starts. Resolves false if it was stopped or couldn't play. */
  const hear = useCallback((i: number, l: ChainLink) => new Promise<boolean>((done) => {
    const song = lyrics?.songs.get(l.day), lines = lyrics?.data.tracks[l.day], me = ++run.current;
    audio.current?.pause();
    if (!song?.audioUrl || !lines) { setPlaying(null); done(false); return; }
    const gp = useGlobalPlayer.getState(); if (gp.isPlaying) gp.pause();
    const from = Math.max(0, lines[l.line][0] - 0.25), next = lines[l.line + 1]?.[0];
    const length = Math.min(SNIPPET_MAX, Math.max(3.5, (next ?? from + 6) - from + 1.2));
    const a = (audio.current ??= new Audio());
    const end = (ok: boolean) => { a.onplaying = a.onerror = a.onloadedmetadata = null; if (run.current === me) { a.pause(); setPlaying(null); } done(ok && run.current === me); };
    a.volume = 0; a.preload = 'auto'; a.src = `${song.audioUrl}#t=${from}`;
    setPlaying(i);
    a.onloadedmetadata = () => { if (Math.abs(a.currentTime - from) > 0.5) a.currentTime = from; };
    a.onerror = () => end(false);
    a.onplaying = () => {
      a.onplaying = null;
      // The clock starts with the sound, so loading doesn't eat into the line. Fade in, hold, fade out.
      const t0 = performance.now();
      const tick = () => {
        if (run.current !== me) { done(false); return; }
        const t = (performance.now() - t0) / 1000;
        a.volume = 0.7 * (t < 0.3 ? t / 0.3 : t > length - 0.6 ? Math.max(0, (length - t) / 0.6) : 1);
        if (t < length) window.setTimeout(tick, 40); else end(true);
      };
      tick();
    };
    a.play().catch(() => end(false));
  }), [lyrics]);

  const readAloud = async () => {
    if (reading) { stop(); return; }
    stop(); setReading(true);
    for (let i = 0; i < poem.length; i++) if (!(await hear(i, poem[i]))) break;
    setReading(false);
  };

  // ── Building the poem ──
  const grow = useCallback((from: ChainLink[], word: string, l: Lyrics) => {
    const next = followWord(l.data, from, word);
    return next ? [...from, next] : from;
  }, []);

  // A link can open a finished poem (?p=) or start one and follow its first word (&word=). The page also writes its own
  // address below, so only an address it didn't write starts something new.
  const query = useSearch(), mine = useRef<string | null>(null);
  useEffect(() => {
    if (mine.current !== null && query === mine.current) return;
    let live = true;
    loadLyrics().then((l) => {
      if (!live) return;
      const q = new URLSearchParams(query), given = readPoem(l.data, q.get('p')), word = q.get('word');
      const first = given.length ? given : [startLine(l.data, getCurrentDay())];
      stop(); setLyrics(l); setPoem(word ? grow(first, word, l) : first);
    }).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [tries, grow, query, stop]);

  // Keep the poem in the address, so a refresh or a shared link brings it back.
  useEffect(() => {
    if (!poem.length) return;
    mine.current = `p=${poemCode(poem)}`;
    window.history.replaceState(window.history.state, '', `/chain?${mine.current}`);
  }, [poem]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 2600); return () => clearTimeout(t); }, [note]);

  const follow = (word: string) => {
    if (!lyrics) return;
    const next = grow(poem, word, lyrics); if (next === poem) return;
    audioManager.playSfx('swipe', 0.35); setReading(false); setPoem(next); void hear(next.length - 1, next[next.length - 1]);
  };
  const surprise = () => {
    if (!data) return;
    const days = Object.keys(data.tracks).map(Number).filter((d) => !poem.some((l) => l.day === d));
    for (let i = 0; i < 12; i++) {
      const l = openingLine(data, days[Math.floor(Math.random() * days.length)]);
      if (l) { audioManager.playSfx('swipe', 0.35); stop(); setPoem([...poem, l]); return; }
    }
  };
  const restart = () => { if (data) { stop(); audioManager.playSfx('tap_nav', 0.2); setPoem([startLine(data)]); window.scrollTo({ top: 0 }); } };
  const undo = () => { stop(); setPoem(poem.slice(0, -1)); };

  const text = useMemo(() => (lyrics ? poem.map((l) => lineText(lyrics.data, l)).join('\n') : ''), [poem, lyrics]);
  const link = `${window.location.origin}/chain?p=${poemCode(poem)}`;
  const copy = async () => {
    const credits = [...new Set(poem.map((l) => lyrics?.songs.get(l.day)?.title).filter(Boolean))].join(', ');
    try { await navigator.clipboard.writeText(`${text}\n\nFrom ${credits}, by TH3SCR1B3\n${link}`); setNote('Poem copied.'); } catch { setNote('Couldn’t copy. Your browser blocked it.'); }
  };
  const share = async () => {
    if (!navigator.share) { try { await navigator.clipboard.writeText(link); setNote('Link copied. It opens your poem.'); } catch { setNote('Couldn’t copy the link. Your browser blocked it.'); } return; }
    try { await navigator.share({ title: 'A poem from PIM', text, url: link }); } catch { /* closed the share sheet */ }
  };

  // ── The thread: a curve from each word that was tapped to the same word in the next line ──
  const box = useRef<HTMLOListElement>(null);
  const [thread, setThread] = useState<{ w: number; h: number; d: string[] }>({ w: 0, h: 0, d: [] });
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const measure = () => {
      const o = el.getBoundingClientRect(), d: string[] = [];
      poem.forEach((l, i) => {
        const a = l.via && el.querySelector(`[data-out="${i - 1}"]`), b = l.via && el.querySelector(`[data-in="${i}"]`);
        if (!a || !b) return;
        const p = a.getClientRects()[0], q = b.getClientRects()[0];
        const x1 = p.left + p.width / 2 - o.left, y1 = p.bottom - o.top - 2, x2 = q.left + q.width / 2 - o.left, y2 = q.top - o.top + 4, m = Math.max(30, (y2 - y1) * 0.55);
        d.push(`M${x1.toFixed(1)} ${y1.toFixed(1)}C${x1.toFixed(1)} ${(y1 + m).toFixed(1)} ${x2.toFixed(1)} ${(y2 - m).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`);
      });
      setThread({ w: o.width, h: o.height, d });
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [poem, lyrics]);

  // Bring a new line into view.
  useEffect(() => {
    if (poem.length > 1) box.current?.lastElementChild?.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
  }, [poem.length]);

  if (failed || !lyrics || !data || !poem.length) {
    return (
      <div className="pm"><div className="pm-wait">
        {failed ? <><p role="alert">The lyrics didn’t load. Check your connection and try again.</p><button type="button" className="pm-btn" onClick={() => { setFailed(false); setTries(tries + 1); }}>Try again</button></> : <p>Loading the lyrics…</p>}
      </div></div>
    );
  }

  const last = poem.length - 1, current = poem[last], lit = linksIn(data, current);
  return (
    <div className="pm" data-reading={playing !== null || undefined}>
      <header className="pm-head">
        <h1>Poem maker</h1>
        <p>{poem.length === 1 ? 'Tap an underlined word. The next line comes from another song that sings it.' : `${poem.length} lines from ${new Set(poem.map((l) => l.day)).size} songs. Keep tapping, or play it back.`}</p>
      </header>

      <div className="pm-poem">
        <ol ref={box} aria-label="Your poem">
          {poem.map((l, i) => {
            const song = lyrics.songs.get(l.day), title = song?.title ?? `Day ${l.day}`, isLast = i === last, out = poem[i + 1]?.via;
            let usedIn = false, usedOut = false;
            return (
              <li key={`${i}-${l.day}-${l.line}`} data-last={isLast || undefined} data-playing={playing === i || undefined}
                style={{ '--wide': Math.round(72 + seeded(l.day) * 56), '--in': i ? seeded(l.day * 3.7).toFixed(2) : 0 } as CSSProperties}>
                <p>
                  {lineText(data, l).split(/(\s+)/).map((tok, j) => {
                    const w = hookOf(data, tok);
                    if (!w || /^\s+$/.test(tok)) return tok;
                    const isIn = w === l.via && !usedIn, isOut = w === out && !usedOut;
                    if (isIn) usedIn = true; if (isOut) usedOut = true;
                    const marks = { 'data-in': isIn ? i : undefined, 'data-out': isOut ? i : undefined };
                    if (isLast && lit.has(w)) {
                      const n = data.index[w].filter(([d]) => d !== l.day).length;
                      return <button key={j} type="button" {...marks} onClick={() => follow(w)} aria-label={`${tok}. Follow it to ${n === 1 ? '1 other song' : `one of ${n} other songs`}`}>{tok}</button>;
                    }
                    return isIn || isOut ? <mark key={j} {...marks}>{tok}</mark> : <span key={j}>{tok}</span>;
                  })}
                </p>
                <div className="pm-by">
                  <button type="button" onClick={() => (playing === i ? stop() : void hear(i, l))} aria-label={playing === i ? 'Stop' : `Hear this line from ${title}`}>{playing === i ? <Pause size={17} /> : <Volume2 size={17} />}{title}</button>
                  {isLast && song && <Link href={`/play/${song.id}`} onClick={stop}><Play size={15} /> Play the song</Link>}
                </div>
              </li>
            );
          })}
        </ol>
        <svg width={thread.w} height={thread.h} viewBox={`0 0 ${thread.w || 1} ${thread.h || 1}`} aria-hidden>
          {thread.d.map((d, i) => <path key={i} d={d} pathLength={1} />)}
        </svg>
      </div>
      {lit.size === 0 && <p className="pm-dead">No other song sings these words. Take one back, or let us pick a line.</p>}

      <div className="pm-tools" role="group" aria-label="Your poem">
        {poem.length > 1 && <button type="button" className="pm-btn" onClick={() => void readAloud()}>{reading ? <><Pause size={18} /> Stop</> : <><Play size={18} /> Play the poem</>}</button>}
        {poem.length > 1 && <button type="button" className="pm-btn" onClick={() => void share()}><Share2 size={18} /> Share</button>}
        {poem.length > 1 && <button type="button" className="pm-btn is-line" onClick={() => void copy()}><Copy size={18} /> Copy</button>}
        <button type="button" className="pm-btn is-line" onClick={surprise}><Shuffle size={18} /> Any line</button>
        {poem.length > 1 && <button type="button" className="pm-btn is-line" onClick={undo}><Undo2 size={18} /> Take one back</button>}
        <button type="button" className="pm-btn is-line" onClick={restart}><RotateCcw size={18} /> Start over</button>
        <p role="status">{note}</p>
      </div>
    </div>
  );
}
