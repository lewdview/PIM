/**
 * Tips during a song, for the note that's about to land and only while the player needs them.
 * It reads the notes and never touches them, so it can't change a score.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Note } from '@/game/types';
import { keyLabel } from '@/lib/options';
import { learn, loadCoach, moveOf, needsHelp, saveCoach, STRUGGLING, type Move } from '@/lib/playCoach';
import './playCoach.css';

interface NoteLike { note: Note; hit: boolean; missed: boolean; autoplayedBySurge?: boolean }
interface Props {
  notes: MutableRefObject<NoteLike[]>;
  phase: MutableRefObject<string>;
  getTime: () => number;
  keys: MutableRefObject<[string, string, string]>;
  input: MutableRefObject<'touch' | 'mouse' | 'key' | 'gamepad'>;
  /** Counts up each time the first song forgives a fail. */
  saves: number;
  /** Practice: teach every move again. */
  fresh: boolean;
}

const LOOK_AHEAD = 3;
const TURN = { up: 0, 'up-right': 45, right: 90, 'down-right': 135, down: 180, 'down-left': 225, left: 270, 'up-left': 315 };
const WAY = { up: 'up', 'up-right': 'up and right', right: 'right', 'down-right': 'down and right', down: 'down', 'down-left': 'down and left', left: 'left', 'up-left': 'up and left' };

function tip(move: Move, note: Note, touch: boolean, keys: string[], struggling: boolean): string {
  const press = touch ? 'Tap the lane' : `Press ${keys[note.lane] ?? keys[1]}`;
  if (move === 'swipe') return touch ? `Swipe ${WAY[note.swipeDirection ?? 'up']} as it reaches the line` : `Press the ${WAY[note.swipeDirection ?? 'up']} arrow at the line`;
  if (move === 'hold') return struggling ? 'Don’t let go until the ribbon ends' : touch ? 'Press and hold until the ribbon ends' : `Hold ${keys[note.lane] ?? keys[1]} until the ribbon ends`;
  return struggling ? `${press} right as it touches the line` : `${press} when the note reaches the line`;
}

export default function PlayCoach({ notes, phase, getTime, keys, input, saves, fresh }: Props) {
  const [shown, setShown] = useState<{ move: Move; text: string; turn: number } | null>(null);
  const [saved, setSaved] = useState(false);
  const state = useRef(loadCoach(fresh));

  useEffect(() => {
    const counted = new WeakSet<NoteLike>();
    const id = setInterval(() => {
      if (phase.current !== 'playing') return;
      const t = getTime();
      let next: { n: Note; move: Move } | null = null;
      let changed = false;
      for (const ns of notes.current) {
        if (ns.note.time > t + LOOK_AHEAD) break;
        const move = moveOf(ns.note.type);
        if (!move) continue;
        if (ns.hit || ns.missed) {
          if (counted.has(ns)) continue;
          counted.add(ns);
          if (!ns.autoplayedBySurge) { learn(state.current[move], ns.hit); changed = true; }
        } else if (!next && ns.note.time > t - 0.1 && needsHelp(state.current[move])) next = { n: ns.note, move };
      }
      if (changed) saveCoach(state.current);
      const labels = keys.current.map(keyLabel);
      const text = next && tip(next.move, next.n, input.current === 'touch', labels, state.current[next.move].missRow >= STRUGGLING);
      setShown((was) => (was?.text === text ? was : next && text ? { move: next.move, text, turn: TURN[next.n.swipeDirection ?? 'up'] } : null));
    }, 120);
    return () => clearInterval(id);
  }, [notes, phase, getTime, keys, input]);

  useEffect(() => {
    if (saves !== 1) return; // Say it once.
    setSaved(true);
    const id = setTimeout(() => setSaved(false), 3200);
    return () => clearTimeout(id);
  }, [saves]);

  if (saved) return <div className="coach" role="status"><b>Keep going. You can’t fail your first song.</b></div>;
  if (!shown) return null;
  return (
    <div className="coach" role="status" data-move={shown.move}>
      <svg viewBox="0 0 40 40" aria-hidden="true">
        {shown.move === 'tap' && <><circle cx="20" cy="20" r="8" fill="currentColor" /><circle className="ring" cx="20" cy="20" r="15" fill="none" stroke="currentColor" strokeWidth="3" /></>}
        {shown.move === 'hold' && <><rect x="14" y="4" width="12" height="32" rx="6" fill="currentColor" opacity=".35" /><rect className="fill" x="14" y="4" width="12" height="32" rx="6" fill="currentColor" /></>}
        {shown.move === 'swipe' && <g transform={`rotate(${shown.turn} 20 20)`}><path className="go" d="M20 5 33 19H25V35H15V19H7Z" fill="currentColor" /></g>}
      </svg>
      <b>{shown.text}</b>
    </div>
  );
}
