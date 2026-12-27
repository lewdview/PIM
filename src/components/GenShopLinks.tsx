import { Link } from 'wouter';
import { getGen1Day } from '../lib/gen1';

/** The two shops, side by side: Gen 1 wax packs and the last of Gen 0. */
export default function GenShopLinks() {
  const base = 'min-h-[60px] px-4 rounded-md flex items-center justify-center text-center text-lg font-bold';
  return (
    <nav aria-label="Card shops" className="w-full max-w-4xl mx-auto grid grid-cols-2 gap-3">
      <Link href="/next-vault?gen=1" className={base} style={{ background: '#ffe11c', color: '#14041f' }}>{getGen1Day() > 0 ? 'Gen 1 wax packs, $1' : 'Gen 1 shop, opens soon'}</Link>
      <Link href="/next-vault?gen=0" className={base} style={{ background: '#fff', color: '#14041f' }}>Gen 0 packs left</Link>
    </nav>
  );
}
