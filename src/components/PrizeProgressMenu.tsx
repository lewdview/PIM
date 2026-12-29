import { useVaultStore } from '../store/useVaultStore';
import { paidSteps, rewardsFor, rewardSongId, stepLabel } from '../lib/scoreRewards';
import { deluxeSongId } from '../lib/deluxe';
import { songIdDay } from '../lib/songId';

/** What a good score on this song pays, and what you've already had. */
export default function PrizeProgressMenu({ songId }: { songId: string }) {
  const claimed = useVaultStore((s) => s.claimedRewards);
  const day = songIdDay(songId);
  const charts = [{ id: songId, tag: '' }, ...(day ? [{ id: deluxeSongId(day), tag: 'Deluxe ' }] : [])];
  const rows = charts.flatMap(({ id, tag }) => {
    const paid = paidSteps(claimed[rewardSongId(id)]);
    return rewardsFor(id).map((r) => ({ key: r.id, at: `${tag}${tag ? stepLabel(r).toLowerCase() : stepLabel(r)}`, what: r.what, done: paid.has(r.id) }));
  });
  if (rows.length === 0) return null;
  return (
    <section aria-label="Score rewards" className="border border-white/15 p-4">
      <h3 className="text-base font-bold text-white m-0 mb-2">Score rewards</h3>
      <ul className="list-none m-0 p-0">
        {rows.map((r) => (
          <li key={r.key} className="flex items-baseline gap-3 py-2 text-sm leading-snug border-t border-white/10 first:border-t-0">
            <b className="w-24 shrink-0 text-white">{r.at}</b>
            <span className={`flex-1 ${r.done ? 'text-white/60' : 'text-white/90'}`}>{r.what}</span>
            {r.done && <span className="shrink-0 font-bold" style={{ color: '#39FF14' }}>Got it</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
