/**
 * PoemStarter.tsx: one live lyric with the words other songs sing too. Tapping a word opens the poem maker, already one
 * line in. Used in the menu and on each week of the story.
 */
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { hookOf, lineText, linksIn, loadLyrics, poemCode, startLine, type ChainLink, type Lyrics } from '../game/wordChain';
import { getCurrentDay } from '../utils/dayCalc';
import './poemStarter.css';

/** `days`: songs to open on, best first. Falls back to any song. */
export default function PoemStarter({ title, days, onGo }: { title: string; days?: number[]; onGo?: () => void }) {
  const [, go] = useLocation();
  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const [line, setLine] = useState<ChainLink | null>(null);
  const key = days?.join() ?? '';
  useEffect(() => {
    let live = true;
    loadLyrics().then((l) => {
      if (!live) return;
      const want = key ? key.split(',').map(Number) : [getCurrentDay()];
      setLyrics(l); setLine(startLine(l.data, want.find((d) => l.data.tracks[d]) ?? want[0]));
    }).catch(() => { /* the button below still opens the page */ });
    return () => { live = false; };
  }, [key]);

  const open = (word?: string) => {
    onGo?.();
    go(line ? `/chain?p=${poemCode([line])}${word ? `&word=${encodeURIComponent(word)}` : ''}` : '/chain');
  };
  const lit = lyrics && line ? linksIn(lyrics.data, line) : null;
  return (
    <section className="poem-start" aria-labelledby="poem-start-h">
      <div>
        <h2 id="poem-start-h">{title}</h2>
        <p>Tap an underlined word. It takes you to another song that sings it, and the lines become your poem.</p>
      </div>
      <p className="poem-start-line">
        {lyrics && line && lit ? lineText(lyrics.data, line).split(/(\s+)/).map((tok, i) => {
          const w = hookOf(lyrics.data, tok);
          return w && lit.has(w) ? <button key={i} type="button" onClick={() => open(w)}>{tok}</button> : <span key={i}>{tok}</span>;
        }) : <button type="button" onClick={() => open()}>Start a poem</button>}
      </p>
    </section>
  );
}
