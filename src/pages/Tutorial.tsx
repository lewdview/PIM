/** Learn to play: the three moves on one page, for anyone who wants them. Nobody is sent here. */
import { useLocation } from 'wouter';
import { getFeaturedDay } from '@/utils/dayCalc';
import { keyLabel, loadOpts } from '@/lib/options';
import './tutorial.css';

export default function Tutorial() {
  const [, setLocation] = useLocation();
  const keys = loadOpts().laneKeys.map(keyLabel);
  const touch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  const moves = [
    { id: 'tap', name: 'Tap', text: touch ? 'Tap a lane when its note reaches the line.' : `Press ${keys[0]}, ${keys[1]} or ${keys[2]} when a note in that lane reaches the line.` },
    { id: 'hold', name: 'Hold', text: 'Some notes have a ribbon. Hold on until it ends. Holding also wins back a miss.' },
    { id: 'swipe', name: 'Swipe', text: touch ? 'Notes with an arrow want a swipe that way.' : 'Notes with an arrow want that arrow key.' },
  ];
  return (
    <div className="learn">
      <h1>Three moves. That’s the whole game.</h1>
      <ul>
        {moves.map((m) => (
          <li key={m.id} data-move={m.id}>
            <div className="demo" aria-hidden="true"><i className="line" /><i className="note" /></div>
            <h2>{m.name}</h2>
            <p>{m.text}</p>
          </li>
        ))}
      </ul>
      <p className="more">Miss three notes and the song stops, with three chances to continue. You can’t fail until you’ve cleared your first song.</p>
      <button type="button" onClick={() => setLocation(`/play/day-${String(getFeaturedDay()).padStart(3, '0')}?coach=1`)}>Practice with today’s song</button>
    </div>
  );
}
