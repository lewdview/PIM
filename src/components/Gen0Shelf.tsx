import { Link } from 'wouter';
import FoilPackFace from './foil/FoilPackFace';
import { GEN0_SHOP } from '../lib/gen0Shop';
import './gen0Shelf.css';

/** The four Gen 0 packs on the home pages. Tapping one opens it in the shop. */
export default function Gen0Shelf() {
  return (
    <section className="g0-shelf" aria-labelledby="g0-shelf-h">
      <h2 id="g0-shelf-h">Gen 0 packs</h2>
      <ul>
        {GEN0_SHOP.map(({ category, name, promise, pack }) => (
          <li key={category}>
            <Link href={`/next-vault?gen=0#${category}`}>
              <span className="g0-pack"><FoilPackFace accent={pack.accent} label={name} coverUrl={pack.coverImage} category={category} fullArt={category === 'bombshell'} cardCount={pack.cardCount} hideStickers active={false} /></span>
              <b>{name}</b>
              <span>{promise}</span>
              <strong>{pack.price}</strong>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
